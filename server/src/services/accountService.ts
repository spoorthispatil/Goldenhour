import crypto from 'node:crypto';
import { ApprovalStatus, AuthTokenPurpose, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { emailProviderConfigured, sendEmail } from '../notifications/providers';
import type { ApprovalAction, ProfileInput } from '../validation/account';

const TOKEN_TTL_MS = 60 * 60 * 1000;
const BCRYPT_COST = 10;

export class AccountError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AccountError';
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function newToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function accountLink(path: string, token: string): string {
  return `${env.clientOrigin.replace(/\/$/, '')}${path}?token=${token}`;
}

interface TokenDispatch {
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  provider: string;
  detail: string | null;
  /** Development-only convenience while no email provider is configured. */
  devToken?: string;
}

async function dispatchTokenEmail(input: {
  to: string;
  subject: string;
  text: string;
  token: string;
}): Promise<TokenDispatch> {
  const result = await sendEmail({
    to: input.to,
    subject: input.subject,
    text: input.text,
  });
  const dispatch: TokenDispatch = {
    status: result.status,
    provider: result.provider,
    detail: result.detail,
  };
  // Expose the token only outside production and only when the email could not
  // be sent; the link is otherwise delivered by the email provider.
  if (result.status !== 'SENT' && !env.isProduction) {
    dispatch.devToken = input.token;
  }
  return dispatch;
}

export function serializeAccount(user: {
  userId: string;
  username: string;
  role: UserRole;
  fullName: string | null;
  email: string | null;
  phone?: string | null;
  emailVerifiedAt: Date | null;
  approvalStatus: ApprovalStatus;
  createdAt: Date;
  hospital: { name: string } | null;
  patient: { name: string } | null;
}) {
  return {
    userId: user.userId,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    emailVerified: Boolean(user.emailVerifiedAt),
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    approvalStatus: user.approvalStatus,
    hospitalName: user.hospital?.name ?? null,
    patientName: user.patient?.name ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

const accountInclude = {
  hospital: { select: { name: true } },
  patient: { select: { name: true } },
} as const;

export async function getAccount(userId: string) {
  const user = await prisma.user.findUnique({
    where: { userId },
    include: accountInclude,
  });
  if (!user) {
    throw new AccountError('ACCOUNT_MISSING', 404, 'This account no longer exists.');
  }
  return { account: serializeAccount(user) };
}

export async function updateProfile(userId: string, input: ProfileInput) {
  const current = await prisma.user.findUnique({ where: { userId } });
  if (!current) {
    throw new AccountError('ACCOUNT_MISSING', 404, 'This account no longer exists.');
  }

  const emailChanged =
    input.email !== undefined && (input.email ?? null) !== current.email;
  try {
    const user = await prisma.user.update({
      where: { userId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        // A changed address must be verified again.
        ...(emailChanged ? { emailVerifiedAt: null } : {}),
      },
      include: accountInclude,
    });

    if (emailChanged && current.email) {
      await prisma.authToken.updateMany({
        where: { userId, purpose: AuthTokenPurpose.EMAIL_VERIFICATION, usedAt: null },
        data: { usedAt: new Date() },
      });
    }

    return {
      account: serializeAccount(user),
      message: emailChanged
        ? 'Profile saved. Verify the new email address from the account page.'
        : 'Profile saved.',
    };
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw new AccountError(
        'EMAIL_TAKEN',
        409,
        'That email address is already used by another account.',
      );
    }
    throw error;
  }
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
) {
  const user = await prisma.user.findUnique({ where: { userId } });
  if (!user) {
    throw new AccountError('ACCOUNT_MISSING', 404, 'This account no longer exists.');
  }
  const matches = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!matches) {
    throw new AccountError(
      'INVALID_PASSWORD',
      401,
      'The current password is not correct.',
    );
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await prisma.user.update({ where: { userId }, data: { passwordHash } });
  // Any outstanding reset links stop working once the password is changed.
  await prisma.authToken.updateMany({
    where: { userId, purpose: AuthTokenPurpose.PASSWORD_RESET, usedAt: null },
    data: { usedAt: new Date() },
  });
  return { message: 'Password changed. Use it the next time you sign in.' };
}

async function issueToken(userId: string, purpose: AuthTokenPurpose): Promise<string> {
  await prisma.authToken.updateMany({
    where: { userId, purpose, usedAt: null },
    data: { usedAt: new Date() },
  });
  const token = newToken();
  await prisma.authToken.create({
    data: {
      userId,
      purpose,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    },
  });
  return token;
}

/**
 * Starts a password reset. The response is always the same whether or not the
 * identifier exists, so the endpoint cannot be used to enumerate accounts.
 * Outside production, when no email provider is configured, the token is
 * returned so the reset can still be completed locally.
 */
export async function requestPasswordReset(identifier: string) {
  const key = identifier.trim().toLowerCase();
  const user = await prisma.user.findFirst({
    where: key.includes('@')
      ? { email: key }
      : { username: identifier.trim() },
  });

  if (!user || user.approvalStatus === ApprovalStatus.REJECTED) {
    return {
      status: 'accepted' as const,
      message: 'If that account exists, a reset link has been prepared.',
      delivery: null,
    };
  }

  const token = await issueToken(user.userId, AuthTokenPurpose.PASSWORD_RESET);
  const link = accountLink('/reset-password', token);
  const subject = 'Reset your GoldenHour password';
  const text = [
    `Hello ${user.fullName ?? user.username},`,
    '',
    'Use this link to choose a new GoldenHour password. It expires in one hour:',
    link,
    '',
    'If you did not ask for this, ignore the email; your password stays unchanged.',
  ].join('\n');

  const delivery = user.email
    ? await dispatchTokenEmail({ to: user.email, subject, text, token })
    : emailProviderConfigured()
      ? {
          status: 'SKIPPED' as const,
          provider: 'resend',
          detail: 'NO_EMAIL_ON_ACCOUNT',
        }
      : {
          status: 'SKIPPED' as const,
          provider: 'resend',
          detail: 'EMAIL_NOT_CONFIGURED',
          ...(env.isProduction ? {} : { devToken: token }),
        };

  return {
    status: 'accepted' as const,
    message: 'If that account exists, a reset link has been prepared.',
    delivery,
  };
}

export async function resetPassword(token: string, newPassword: string) {
  const record = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (
    !record ||
    record.purpose !== AuthTokenPurpose.PASSWORD_RESET ||
    record.usedAt ||
    record.expiresAt.getTime() < Date.now()
  ) {
    throw new AccountError(
      'INVALID_RESET_TOKEN',
      400,
      'This reset link is invalid or has expired. Request a new one.',
    );
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await prisma.$transaction([
    prisma.user.update({ where: { userId: record.userId }, data: { passwordHash } }),
    prisma.authToken.update({ where: { tokenId: record.tokenId }, data: { usedAt: new Date() } }),
    prisma.authToken.updateMany({
      where: {
        userId: record.userId,
        purpose: AuthTokenPurpose.PASSWORD_RESET,
        usedAt: null,
      },
      data: { usedAt: new Date() },
    }),
  ]);

  return { message: 'Password reset. Sign in with the new password.' };
}

export async function requestEmailVerification(userId: string) {
  const user = await prisma.user.findUnique({ where: { userId } });
  if (!user) {
    throw new AccountError('ACCOUNT_MISSING', 404, 'This account no longer exists.');
  }
  if (!user.email) {
    throw new AccountError(
      'NO_EMAIL',
      400,
      'Add an email address on this page before requesting verification.',
    );
  }
  if (user.emailVerifiedAt) {
    return {
      account: serializeAccount({ ...user, hospital: null, patient: null }),
      delivery: { status: 'SKIPPED' as const, provider: 'none', detail: 'ALREADY_VERIFIED' },
      message: 'This email address is already verified.',
    };
  }

  const token = await issueToken(user.userId, AuthTokenPurpose.EMAIL_VERIFICATION);
  const link = accountLink('/account', token);
  const delivery = await dispatchTokenEmail({
    to: user.email,
    subject: 'Verify your GoldenHour email',
    text: [
      `Hello ${user.fullName ?? user.username},`,
      '',
      'Confirm this email address with the link below. It expires in one hour:',
      link,
      '',
      'If you did not add this address, ignore the email.',
    ].join('\n'),
    token,
  });

  return {
    account: serializeAccount({ ...user, hospital: null, patient: null }),
    delivery,
    message:
      delivery.status === 'SENT'
        ? 'Verification email sent.'
        : 'Email is not configured; use the development token shown below.',
  };
}

export async function verifyEmail(userId: string, token: string) {
  const record = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (
    !record ||
    record.userId !== userId ||
    record.purpose !== AuthTokenPurpose.EMAIL_VERIFICATION ||
    record.usedAt ||
    record.expiresAt.getTime() < Date.now()
  ) {
    throw new AccountError(
      'INVALID_VERIFICATION_TOKEN',
      400,
      'This verification link is invalid or has expired. Request a new one.',
    );
  }

  const [, user] = await prisma.$transaction([
    prisma.authToken.update({ where: { tokenId: record.tokenId }, data: { usedAt: new Date() } }),
    prisma.user.update({
      where: { userId },
      data: { emailVerifiedAt: new Date() },
      include: accountInclude,
    }),
  ]);

  return {
    account: serializeAccount(user),
    message: 'Email verified.',
  };
}

// ---------------------------------------------------------------------------
// Staff approvals (dispatchers act as the operations admins)
// ---------------------------------------------------------------------------

export async function listPendingStaff() {
  const users = await prisma.user.findMany({
    where: { role: UserRole.HOSPITAL, approvalStatus: ApprovalStatus.PENDING },
    orderBy: { createdAt: 'asc' },
    include: accountInclude,
  });
  return {
    staff: users.map((user) => ({
      ...serializeAccount(user),
      hospitalName: user.hospital?.name ?? null,
    })),
    count: users.length,
  };
}

export async function decideStaffApproval(
  targetUserId: string,
  action: ApprovalAction,
  actorUserId: string,
  reason: string | null,
) {
  const target = await prisma.user.findUnique({
    where: { userId: targetUserId },
    include: accountInclude,
  });
  if (!target || target.role !== UserRole.HOSPITAL) {
    throw new AccountError(
      'STAFF_NOT_FOUND',
      404,
      'No hospital staff account exists with that id.',
    );
  }
  if (target.approvalStatus !== ApprovalStatus.PENDING) {
    throw new AccountError(
      'ALREADY_DECIDED',
      409,
      `${target.username} is already ${target.approvalStatus.toLowerCase()}.`,
    );
  }

  const approved = action === 'APPROVE';
  const user = await prisma.user.update({
    where: { userId: targetUserId },
    data: {
      approvalStatus: approved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
      approvedAt: new Date(),
      approvedBy: actorUserId,
      rejectedReason: approved ? null : reason,
    },
    include: accountInclude,
  });

  return {
    account: serializeAccount(user),
    message: approved
      ? `${user.username} approved. They can sign in now.`
      : `${user.username} rejected.`,
  };
}
