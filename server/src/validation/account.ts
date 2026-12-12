import type { FieldError } from './ambulanceSearch';

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 72;
export const MAX_NAME = 100;
export const MAX_EMAIL = 160;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
export const APPROVAL_ACTIONS = ['APPROVE', 'REJECT'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export type Validation<T> =
  | { ok: true; value: T }
  | { ok: false; errors: FieldError[] };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function validatePassword(value: unknown): string | null {
  if (typeof value !== 'string') return 'Password is required.';
  if (value.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters.`;
  }
  if (value.length > MAX_PASSWORD) {
    return `Password must be at most ${MAX_PASSWORD} characters.`;
  }
  return null;
}

export function validateEmail(value: unknown): string | null {
  if (typeof value !== 'string') return 'Email must be text.';
  const email = value.trim();
  if (email.length < 5 || email.length > MAX_EMAIL) {
    return `Email must be ${MAX_EMAIL} characters or fewer.`;
  }
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address.';
  return null;
}

export const PHONE_PATTERN = /^\+?[0-9 ()-]{7,20}$/;

export interface ProfileInput {
  fullName?: string | null;
  email?: string | null;
  /** Mobile number used as the hospital's SMS alert fallback. */
  phone?: string | null;
}

export function validateProfile(body: unknown): Validation<ProfileInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  const value: ProfileInput = {};

  if (input.fullName !== undefined) {
    if (input.fullName === null || input.fullName === '') {
      value.fullName = null;
    } else {
      const fullName = text(input.fullName);
      if (fullName.length < 2 || fullName.length > MAX_NAME) {
        errors.push({
          field: 'fullName',
          message: `Full name must be 2-${MAX_NAME} characters.`,
        });
      } else {
        value.fullName = fullName;
      }
    }
  }

  if (input.email !== undefined) {
    if (input.email === null || input.email === '') {
      value.email = null;
    } else {
      const message = validateEmail(input.email);
      if (message) errors.push({ field: 'email', message });
      else value.email = text(input.email).toLowerCase();
    }
  }

  if (input.phone !== undefined) {
    if (input.phone === null || input.phone === '') {
      value.phone = null;
    } else {
      const phone = text(input.phone);
      if (!PHONE_PATTERN.test(phone)) {
        errors.push({
          field: 'phone',
          message: 'Enter a mobile number with country code, for example +919845012345.',
        });
      } else {
        value.phone = phone;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  if (Object.keys(value).length === 0) {
    return {
      ok: false,
      errors: [{ field: 'body', message: 'Provide fullName, email or phone to update.' }],
    };
  }
  return { ok: true, value };
}

export function validateChangePassword(body: unknown): Validation<{
  currentPassword: string;
  newPassword: string;
}> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  if (typeof input.currentPassword !== 'string' || !input.currentPassword) {
    errors.push({ field: 'currentPassword', message: 'Current password is required.' });
  }
  const passwordError = validatePassword(input.newPassword);
  if (passwordError) errors.push({ field: 'newPassword', message: passwordError });
  if (
    typeof input.currentPassword === 'string' &&
    typeof input.newPassword === 'string' &&
    input.currentPassword &&
    input.currentPassword === input.newPassword
  ) {
    errors.push({
      field: 'newPassword',
      message: 'The new password must be different from the current one.',
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      currentPassword: input.currentPassword as string,
      newPassword: input.newPassword as string,
    },
  };
}

export function validateIdentifier(body: unknown): Validation<{ identifier: string }> {
  const input = (body ?? {}) as Record<string, unknown>;
  const identifier = text(input.identifier ?? input.email ?? input.username);
  if (identifier.length < 3 || identifier.length > MAX_EMAIL) {
    return {
      ok: false,
      errors: [
        {
          field: 'identifier',
          message: 'Enter your username or the email on your account.',
        },
      ],
    };
  }
  return { ok: true, value: { identifier } };
}

export function validateResetPassword(body: unknown): Validation<{
  token: string;
  newPassword: string;
}> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  const token = text(input.token);
  if (!TOKEN_PATTERN.test(token)) {
    errors.push({ field: 'token', message: 'The reset link is not valid.' });
  }
  const passwordError = validatePassword(input.newPassword);
  if (passwordError) errors.push({ field: 'newPassword', message: passwordError });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { token, newPassword: input.newPassword as string } };
}

export function validateVerifyToken(body: unknown): Validation<{ token: string }> {
  const input = (body ?? {}) as Record<string, unknown>;
  const token = text(input.token);
  if (!TOKEN_PATTERN.test(token)) {
    return {
      ok: false,
      errors: [
        {
          field: 'token',
          message: 'Paste the 64-character token from the verification email.',
        },
      ],
    };
  }
  return { ok: true, value: { token } };
}

export function validateApproval(body: unknown): Validation<{
  action: ApprovalAction;
  reason: string | null;
}> {
  const input = (body ?? {}) as Record<string, unknown>;
  const raw = text(input.action).toUpperCase();
  if (!APPROVAL_ACTIONS.includes(raw as ApprovalAction)) {
    return {
      ok: false,
      errors: [{ field: 'action', message: 'Action must be APPROVE or REJECT.' }],
    };
  }
  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== 'string') {
      return {
        ok: false,
        errors: [{ field: 'reason', message: 'Reason must be text.' }],
      };
    }
    const trimmed = input.reason.trim();
    if (trimmed.length > 300) {
      return {
        ok: false,
        errors: [{ field: 'reason', message: 'Reason must be 300 characters or fewer.' }],
      };
    }
    reason = trimmed || null;
  }
  return { ok: true, value: { action: raw as ApprovalAction, reason } };
}
