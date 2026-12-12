import {
  AlertKind,
  NotificationStatus,
  NotificationChannel,
  Prisma,
  Severity,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { etaMinutes, haversineKm } from '../utils/geo';
import { BED_TYPE_LABELS } from '../services/bedService';
import {
  emailProviderConfigured,
  maskEmail,
  maskPhone,
  sendEmail,
  sendSms,
  sendVoiceCall,
  smsProviderConfigured,
  voiceProviderConfigured,
  type DeliveryResult,
} from './providers';
import { offerLink } from './offerToken';

/**
 * Real "patient is coming" alerts for hospitals.
 *
 * The in-app incoming card is always written by the assignment itself; this
 * module additionally pushes the offer to the hospital's configured channels:
 * the alert email set by the hospital (or, when none is set, the email
 * addresses of its own staff accounts) and its alert phone (or staff mobiles)
 * by SMS, plus an automated voice call for CRITICAL offers where the hospital
 * opted in. A channel whose provider key is missing reports SKIPPED with the
 * reason instead of pretending the hospital was contacted.
 *
 * Every attempt lands in hospital_alert_delivery, keyed by assignment, kind,
 * channel and destination, so a retry updates one row instead of piling up
 * duplicates and the history stays readable.
 */

export interface HospitalAlertChannel {
  channel: 'EMAIL' | 'SMS' | 'VOICE';
  destination: string | null;
  status: DeliveryResult['status'];
  provider: string;
  detail: string | null;
  attempt: number;
}

export interface HospitalAlertResult {
  status: 'SENT' | 'PARTIAL' | 'SKIPPED' | 'FAILED';
  reason: string | null;
  channels: HospitalAlertChannel[];
}

const SEVERITY_RANK: Record<Severity, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3,
};

const SEVERITY_ORDER: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

function atLeast(severity: Severity, minimum: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[minimum];
}

function isSeverity(value: unknown): value is Severity {
  return typeof value === 'string' && SEVERITY_ORDER.includes(value as Severity);
}

/** Local clock hour in the hospitals' timezone (IST). */
function localHour(now = new Date()): number {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return Number(formatted);
}

function inQuietHours(start: number | null, end: number | null, now = new Date()): boolean {
  if (start === null || end === null || start === end) return false;
  const hour = localHour(now);
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

const KIND_LABEL: Record<AlertKind, string> = {
  ALERT: '',
  REMINDER: 'Reminder: ',
  RESEND: 'Resent: ',
};

function alertMessage(input: {
  kind: AlertKind;
  requestId: string;
  severity: string;
  patientName: string;
  patientAge: number;
  hospitalName: string;
  ambulanceRegNo: string;
  distanceKm: number;
  etaMinutes: number;
  bedType: string;
  bloodGroupNeeded: string | null;
  medicineNeeded: string | null;
  expiresInMinutes: number | null;
  link: string;
  reassigned: boolean;
}) {
  const needs = [input.bloodGroupNeeded, input.medicineNeeded].filter(Boolean).join(', ');
  const deadline =
    input.expiresInMinutes === null
      ? ''
      : `Answer within ${input.expiresInMinutes} min or the offer moves to the next hospital.`;
  const prefix = input.reassigned && input.kind === 'ALERT' ? 'Re-routed to you: ' : '';

  return {
    subject: `${KIND_LABEL[input.kind]}${prefix}Incoming ${input.severity} patient ${input.requestId} - ${input.hospitalName}`,
    text: [
      `${prefix}${input.hospitalName} has been assigned an emergency patient.`,
      '',
      `Case: ${input.requestId} (${input.severity})`,
      `Patient: ${input.patientName}, ${input.patientAge} years`,
      `Ambulance: ${input.ambulanceRegNo} - ${input.distanceKm.toFixed(2)} km away, ETA ${input.etaMinutes} min`,
      `Bed reserved: ${BED_TYPE_LABELS[input.bedType as keyof typeof BED_TYPE_LABELS] ?? input.bedType}`,
      needs ? `Needs: ${needs}` : '',
      '',
      deadline,
      'Accept or decline:',
      input.link,
      '',
      'If it is declined or the deadline passes, the ambulance and bed are released and the call is offered to another hospital automatically.',
    ]
      .filter((line) => line !== '')
      .join('\n'),
    sms: [
      `${KIND_LABEL[input.kind]}${input.severity} patient ${input.requestId} for ${input.hospitalName}.`,
      `ETA ${input.etaMinutes} min.`,
      deadline,
      `Accept/decline: ${input.link}`,
    ]
      .filter(Boolean)
      .join(' '),
    voice: `${KIND_LABEL[input.kind]}${input.severity} patient for ${input.hospitalName}. Case ${input.requestId}. Ambulance arrives in about ${input.etaMinutes} minutes. Please open the hospital dashboard to accept or decline.`,
  };
}

interface AlertRecipients {
  emails: string[];
  phones: string[];
  alertEmail: string | null;
  alertPhone: string | null;
  policy: {
    emailMin: Severity;
    smsMin: Severity;
    voiceEnabled: boolean;
    quietStart: number | null;
    quietEnd: number | null;
  };
}

async function resolveRecipients(hospitalId: string): Promise<AlertRecipients> {
  const hospital = await prisma.hospital.findUnique({
    where: { hospitalId },
    select: {
      alertEmail: true,
      alertPhone: true,
      alertEmailMinSeverity: true,
      alertSmsMinSeverity: true,
      alertVoiceEnabled: true,
      alertQuietStart: true,
      alertQuietEnd: true,
      staff: {
        where: { OR: [{ email: { not: null } }, { phone: { not: null } }] },
        select: { email: true, phone: true },
        take: 5,
      },
    },
  });

  const policy = {
    emailMin: isSeverity(hospital?.alertEmailMinSeverity) ? hospital.alertEmailMinSeverity : 'LOW',
    smsMin: isSeverity(hospital?.alertSmsMinSeverity) ? hospital.alertSmsMinSeverity : 'HIGH',
    voiceEnabled: hospital?.alertVoiceEnabled ?? false,
    quietStart: hospital?.alertQuietStart ?? null,
    quietEnd: hospital?.alertQuietEnd ?? null,
  };

  if (!hospital) {
    return {
      emails: [],
      phones: [],
      alertEmail: null,
      alertPhone: null,
      policy: { ...policy, emailMin: 'LOW', smsMin: 'HIGH', voiceEnabled: false },
    };
  }

  const emails = hospital.alertEmail
    ? [hospital.alertEmail]
    : hospital.staff
        .map((staff) => staff.email)
        .filter((email): email is string => Boolean(email && email.includes('@')));

  const phones = hospital.alertPhone
    ? [hospital.alertPhone]
    : hospital.staff
        .map((staff) => staff.phone)
        .filter((phone): phone is string => Boolean(phone && phone.trim()));

  return {
    emails: [...new Set(emails)],
    phones: [...new Set(phones)],
    alertEmail: hospital.alertEmail ?? null,
    alertPhone: hospital.alertPhone ?? null,
    policy,
  };
}

/** One retry for a failed provider call; a stale attempt is never retried twice. */
async function attemptSend(send: () => Promise<DeliveryResult>): Promise<DeliveryResult> {
  const first = await send();
  if (first.status !== 'FAILED') return first;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return send();
}

/**
 * Delivery rows reference the assignment and hospital, so PostgreSQL takes a
 * key-share lock on those rows while the insert runs. Dispatch, closure and
 * reassignment hold write locks on the same rows, and the two orders can
 * cross: PostgreSQL then picks one transaction as the deadlock victim
 * (40P01/40001). The send itself already happened, so dropping the record (or
 * the whole alert) would be wrong; these conflicts are transient, so the write
 * is retried instead.
 */
function isRetryableDeliveryError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034' || error.code === 'P2002') return true;
    const postgresCode = (error.meta as { code?: string } | undefined)?.code;
    if (postgresCode === '40P01' || postgresCode === '40001') return true;
  }
  const message = error instanceof Error ? error.message : '';
  return /deadlock detected|could not serialize/i.test(message);
}

async function withDeliveryWrite<T>(
  assignmentId: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const attempts = 4;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        // Take the assignment's key-share lock before inserting, in the same
        // order every dispatch transaction uses (assignment, then hospital).
        // The insert's own foreign-key check then finds the assignment already
        // locked, so it can never hold the hospital lock while waiting for an
        // assignment that a closure or reassignment is updating.
        await tx.$queryRaw`SELECT 1 FROM assignment WHERE assignment_id = ${assignmentId} FOR KEY SHARE`;
        return write(tx);
      });
    } catch (error) {
      if (attempt >= attempts || !isRetryableDeliveryError(error)) throw error;
      // A lost race is still recoverable: retry with jittered backoff.
      await new Promise((resolve) =>
        setTimeout(resolve, 40 * attempt + Math.floor(Math.random() * 60)),
      );
    }
  }
}

async function recordChannel(input: {
  hospitalId: string;
  assignmentId: string;
  requestId: string;
  kind: AlertKind;
  channel: NotificationChannel;
  destination: string | null;
  provider: string;
  status: NotificationStatus;
  detail: string | null;
}): Promise<number> {
  const attemptIncrement = input.status === NotificationStatus.SKIPPED ? 0 : 1;
  const sentAt = input.status === NotificationStatus.SENT ? new Date() : null;

  const destination = input.destination;
  if (destination !== null) {
    // One row per destination and kind: a retry or a second resend bumps the
    // attempt counter instead of creating a duplicate record.
    const row = await withDeliveryWrite(input.assignmentId, (tx) => tx.hospitalAlertDelivery.upsert({
      where: {
        assignmentId_kind_channel_destination: {
          assignmentId: input.assignmentId,
          kind: input.kind,
          channel: input.channel,
          destination,
        },
      },
      create: {
        hospitalId: input.hospitalId,
        assignmentId: input.assignmentId,
        requestId: input.requestId,
        kind: input.kind,
        channel: input.channel,
        destination,
        provider: input.provider,
        status: input.status,
        detail: input.detail,
        attempt: Math.max(1, attemptIncrement),
        sentAt,
      },
      update: {
        provider: input.provider,
        status: input.status,
        detail: input.detail,
        sentAt,
        ...(attemptIncrement > 0 ? { attempt: { increment: 1 } } : {}),
      },
      select: { attempt: true },
    }));
    return row.attempt;
  }

  // A "no contact" row has no destination, so the compound key cannot match:
  // reuse the single outcome row for this assignment and kind instead.
  return withDeliveryWrite(input.assignmentId, async (tx) => {
    const existing = await tx.hospitalAlertDelivery.findFirst({
      where: {
        assignmentId: input.assignmentId,
        kind: input.kind,
        channel: input.channel,
        destination: null,
      },
      select: { alertId: true },
    });
    if (existing) {
      await tx.hospitalAlertDelivery.update({
        where: { alertId: existing.alertId },
        data: { provider: input.provider, status: input.status, detail: input.detail, sentAt },
      });
      return 1;
    }
    await tx.hospitalAlertDelivery.create({
      data: {
        hospitalId: input.hospitalId,
        assignmentId: input.assignmentId,
        requestId: input.requestId,
        kind: input.kind,
        channel: input.channel,
        destination: null,
        provider: input.provider,
        status: input.status,
        detail: input.detail,
        attempt: 1,
        sentAt,
      },
    });
    return 1;
  });
}

/**
 * Sends one alert (or reminder/resend) for an assignment and records every
 * attempt. Never called on the request path — see queueHospitalAlert.
 */
export async function notifyHospitalOfIncoming(
  assignmentId: string,
  kind: AlertKind = AlertKind.ALERT,
): Promise<HospitalAlertResult> {
  const assignment = await prisma.assignment.findUnique({
    where: { assignmentId },
    include: {
      hospital: { select: { hospitalId: true, name: true, lat: true, lon: true } },
      ambulance: { select: { regNo: true, lat: true, lon: true } },
      request: {
        select: {
          requestId: true,
          severity: true,
          lat: true,
          lon: true,
          bloodGroupNeeded: true,
          medicineNeeded: true,
          patient: true,
        },
      },
    },
  });

  if (!assignment) {
    return { status: 'SKIPPED', reason: 'ASSIGNMENT_NOT_FOUND', channels: [] };
  }
  if (assignment.closedAt) {
    // The offer was answered, expired or reassigned while an alert was queued:
    // sending "incoming patient" now would be wrong.
    return { status: 'SKIPPED', reason: 'ASSIGNMENT_CLOSED', channels: [] };
  }

  const recipients = await resolveRecipients(assignment.hospital.hospitalId);
  const target = assignment.pickupAt
    ? { lat: assignment.hospital.lat, lon: assignment.hospital.lon }
    : { lat: assignment.request.lat, lon: assignment.request.lon };
  const distanceKm = haversineKm(
    { lat: assignment.ambulance.lat, lon: assignment.ambulance.lon },
    target,
  );

  const expiresAt =
    assignment.offerExpiresAt ?? new Date(assignment.assignedAt.getTime() + env.offerTtlSeconds * 1000);
  const expiresInMinutes = Math.max(
    1,
    Math.round((expiresAt.getTime() - Date.now()) / 60_000),
  );
  const link = offerLink(
    assignment.assignmentId,
    assignment.hospital.hospitalId,
    expiresAt,
  );

  const message = alertMessage({
    kind,
    requestId: assignment.request.requestId,
    severity: assignment.request.severity,
    patientName: assignment.request.patient.name,
    patientAge: assignment.request.patient.age,
    hospitalName: assignment.hospital.name,
    ambulanceRegNo: assignment.ambulance.regNo,
    distanceKm,
    etaMinutes: etaMinutes(distanceKm),
    bedType: assignment.bedType,
    bloodGroupNeeded: assignment.request.bloodGroupNeeded,
    medicineNeeded: assignment.request.medicineNeeded,
    expiresInMinutes,
    link,
    reassigned: Boolean(assignment.reassignedFromId),
  });

  const { policy } = recipients;
  const severity = assignment.request.severity;
  const quiet = inQuietHours(policy.quietStart, policy.quietEnd);
  const channels: HospitalAlertChannel[] = [];

  if (atLeast(severity, policy.emailMin)) {
    for (const email of recipients.emails) {
      const result = await attemptSend(() =>
        sendEmail({ to: email, subject: message.subject, text: message.text }),
      );
      const attempt = await recordChannel({
        hospitalId: assignment.hospital.hospitalId,
        assignmentId,
        requestId: assignment.request.requestId,
        kind,
        channel: NotificationChannel.EMAIL,
        destination: maskEmail(email),
        provider: result.provider,
        status: NotificationStatus[result.status],
        detail: result.detail,
      });
      channels.push({
        channel: 'EMAIL',
        destination: maskEmail(email),
        status: result.status,
        provider: result.provider,
        detail: result.detail,
        attempt,
      });
    }
  }

  const smsAllowedByPolicy = atLeast(severity, policy.smsMin);
  const smsBlockedByQuietHours =
    smsAllowedByPolicy && quiet && severity !== Severity.CRITICAL;
  if (smsAllowedByPolicy && recipients.phones.length > 0) {
    for (const phone of recipients.phones) {
      const destination = maskPhone(phone);
      if (smsBlockedByQuietHours) {
        // Recorded, not silently dropped: the hospital can see the text was
        // held back by its own quiet-hours setting.
        const attempt = await recordChannel({
          hospitalId: assignment.hospital.hospitalId,
          assignmentId,
          requestId: assignment.request.requestId,
          kind,
          channel: NotificationChannel.SMS,
          destination,
          provider: 'policy',
          status: NotificationStatus.SKIPPED,
          detail: 'QUIET_HOURS',
        });
        channels.push({
          channel: 'SMS',
          destination,
          status: 'SKIPPED',
          provider: 'policy',
          detail: 'QUIET_HOURS',
          attempt,
        });
        continue;
      }

      const result = await attemptSend(() => sendSms({ to: phone, text: message.sms }));
      const attempt = await recordChannel({
        hospitalId: assignment.hospital.hospitalId,
        assignmentId,
        requestId: assignment.request.requestId,
        kind,
        channel: NotificationChannel.SMS,
        destination,
        provider: result.provider,
        status: NotificationStatus[result.status],
        detail: result.detail,
      });
      channels.push({
        channel: 'SMS',
        destination,
        status: result.status,
        provider: result.provider,
        detail: result.detail,
        attempt,
      });
    }
  }

  const voiceAllowed =
    policy.voiceEnabled && severity === Severity.CRITICAL && recipients.phones.length > 0;
  if (voiceAllowed) {
    for (const phone of recipients.phones) {
      const result = await attemptSend(() =>
        sendVoiceCall({ to: phone, text: message.voice }),
      );
      const attempt = await recordChannel({
        hospitalId: assignment.hospital.hospitalId,
        assignmentId,
        requestId: assignment.request.requestId,
        kind,
        channel: NotificationChannel.VOICE,
        destination: maskPhone(phone),
        provider: result.provider,
        status: NotificationStatus[result.status],
        detail: result.detail,
      });
      channels.push({
        channel: 'VOICE',
        destination: maskPhone(phone),
        status: result.status,
        provider: result.provider,
        detail: result.detail,
        attempt,
      });
    }
  }

  if (channels.length === 0) {
    // Still keep a record: "no alert contact configured" (or a policy that
    // suppressed every channel) is itself an outcome the hospital should see.
    const reason =
      recipients.emails.length === 0 && recipients.phones.length === 0
        ? 'NO_HOSPITAL_CONTACT'
        : 'SUPPRESSED_BY_POLICY';
    await recordChannel({
      hospitalId: assignment.hospital.hospitalId,
      assignmentId,
      requestId: assignment.request.requestId,
      kind,
      channel: NotificationChannel.EMAIL,
      destination: null,
      provider: 'none',
      status: NotificationStatus.SKIPPED,
      detail: reason,
    });
    return { status: 'SKIPPED', reason, channels };
  }

  const sent = channels.filter((channel) => channel.status === 'SENT').length;
  const failed = channels.filter((channel) => channel.status === 'FAILED').length;
  const status: HospitalAlertResult['status'] =
    sent > 0 && sent === channels.length
      ? 'SENT'
      : sent > 0
        ? 'PARTIAL'
        : failed > 0
          ? 'FAILED'
          : 'SKIPPED';

  return {
    status,
    reason:
      status === 'SKIPPED'
        ? channels.find((channel) => channel.detail)?.detail ?? 'PROVIDER_NOT_CONFIGURED'
        : null,
    channels,
  };
}

/**
 * Sends the incoming-patient alert without ever making the caller wait: the
 * send runs in the background and every channel attempt is recorded in
 * hospital_alert_delivery. Used by automatic dispatch, the dispatcher's
 * Assignment desk, reassignment and the offer sweeper alike, so every path
 * alerts the same way.
 */
export function queueHospitalAlert(assignmentId: string, requestId: string): void {
  void notifyHospitalOfIncoming(assignmentId, AlertKind.ALERT).catch((error: unknown) => {
    console.error(
      `[hospital-alert] ${requestId} alert failed:`,
      error instanceof Error ? error.message : error,
    );
  });
}

/** Staff-triggered retry from the hospital dashboard. */
export async function resendHospitalAlert(
  hospitalId: string,
  assignmentId: string,
): Promise<HospitalAlertResult> {
  const assignment = await prisma.assignment.findUnique({
    where: { assignmentId },
    select: { hospitalId: true, closedAt: true, requestId: true },
  });
  if (!assignment || assignment.hospitalId !== hospitalId) {
    return { status: 'SKIPPED', reason: 'ASSIGNMENT_NOT_FOUND', channels: [] };
  }
  if (assignment.closedAt) {
    return { status: 'SKIPPED', reason: 'ASSIGNMENT_CLOSED', channels: [] };
  }
  return notifyHospitalOfIncoming(assignmentId, AlertKind.RESEND);
}

export interface AlertDeliveryFilter {
  take?: number;
  skip?: number;
  channel?: NotificationChannel;
  status?: NotificationStatus;
}

export async function listRecentHospitalAlerts(
  hospitalId: string,
  filter: AlertDeliveryFilter = {},
) {
  const take = Math.min(Math.max(filter.take ?? 8, 1), 50);
  const skip = Math.max(filter.skip ?? 0, 0);
  const where = {
    hospitalId,
    ...(filter.channel ? { channel: filter.channel } : {}),
    ...(filter.status ? { status: filter.status } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.hospitalAlertDelivery.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        alertId: true,
        requestId: true,
        assignmentId: true,
        channel: true,
        kind: true,
        destination: true,
        provider: true,
        status: true,
        detail: true,
        attempt: true,
        sentAt: true,
        createdAt: true,
      },
    }),
    prisma.hospitalAlertDelivery.count({ where }),
  ]);

  return {
    deliveries: rows.map((row) => ({
      ...row,
      sentAt: row.sentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
    total,
    take,
    skip,
  };
}

/** 24-hour delivery health for one hospital, shown above its history. */
export async function alertDeliverySummary(hospitalId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await prisma.hospitalAlertDelivery.groupBy({
    by: ['channel', 'status'],
    where: { hospitalId, createdAt: { gte: since } },
    _count: { _all: true },
  });

  const totals = { SENT: 0, SKIPPED: 0, FAILED: 0 };
  const byChannel: Record<string, { sent: number; skipped: number; failed: number }> = {};
  for (const row of rows) {
    const count = row._count._all;
    totals[row.status] += count;
    const entry =
      byChannel[row.channel] ??
      (byChannel[row.channel] = { sent: 0, skipped: 0, failed: 0 });
    if (row.status === 'SENT') entry.sent += count;
    else if (row.status === 'SKIPPED') entry.skipped += count;
    else entry.failed += count;
  }

  const attempts = totals.SENT + totals.SKIPPED + totals.FAILED;
  return {
    windowHours: 24,
    attempts,
    sent: totals.SENT,
    skipped: totals.SKIPPED,
    failed: totals.FAILED,
    successRate: attempts === 0 ? null : Math.round((totals.SENT / attempts) * 100),
    byChannel,
  };
}

/** Latest alert state per assignment, for the dispatcher desk list. */
export async function assignmentAlertSummaries(assignmentIds: string[]) {
  if (assignmentIds.length === 0) {
    return new Map<
      string,
      {
        status: 'SENT' | 'PARTIAL' | 'SKIPPED' | 'FAILED' | 'PENDING';
        channels: { channel: string; status: string; detail: string | null; attempt: number }[];
      }
    >();
  }

  const rows = await prisma.hospitalAlertDelivery.findMany({
    where: { assignmentId: { in: assignmentIds }, kind: AlertKind.ALERT },
    orderBy: { createdAt: 'asc' },
    select: {
      assignmentId: true,
      channel: true,
      status: true,
      detail: true,
      attempt: true,
      destination: true,
    },
  });

  const byAssignment = new Map<
    string,
    { status: 'SENT' | 'PARTIAL' | 'SKIPPED' | 'FAILED' | 'PENDING'; channels: { channel: string; status: string; detail: string | null; attempt: number }[] }
  >();
  for (const row of rows) {
    const entry =
      byAssignment.get(row.assignmentId) ??
      byAssignment.set(row.assignmentId, { status: 'PENDING', channels: [] }).get(row.assignmentId)!;
    if (row.destination === null && entry.channels.some((c) => c.status === 'SKIPPED')) continue;
    entry.channels.push({
      channel: row.channel,
      status: row.status,
      detail: row.detail,
      attempt: row.attempt,
    });
  }

  for (const entry of byAssignment.values()) {
    const sent = entry.channels.filter((c) => c.status === 'SENT').length;
    const failed = entry.channels.filter((c) => c.status === 'FAILED').length;
    entry.status =
      sent > 0 && sent === entry.channels.length
        ? 'SENT'
        : sent > 0
          ? 'PARTIAL'
          : failed > 0
            ? 'FAILED'
            : 'SKIPPED';
  }

  return byAssignment;
}

/**
 * Open offers where no channel ever reached the hospital, or where the alert
 * arrived but the hospital still has not answered. Shown to the dispatcher so
 * a silent miss becomes visible instead of waiting for the patient to arrive.
 */
export async function dispatcherAlertAttention(limit = 8) {
  const since = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const rows = await prisma.assignment.findMany({
    where: {
      closedAt: null,
      hospitalDecision: 'PENDING',
      assignedAt: { gte: since },
    },
    orderBy: { assignedAt: 'asc' },
    take: 50,
    include: {
      hospital: {
        select: {
          name: true,
          alertEmail: true,
          alertPhone: true,
          staff: { select: { email: true, phone: true } },
        },
      },
      request: { select: { severity: true } },
    },
  });

  const deliveries = await assignmentAlertSummaries(rows.map((row) => row.assignmentId));
  const now = Date.now();

  return rows
    .map((row) => {
      const alert = deliveries.get(row.assignmentId);
      const hasContact =
        Boolean(row.hospital.alertEmail || row.hospital.alertPhone) ||
        row.hospital.staff.some((staff) => staff.email || staff.phone);
      const notified = alert?.status === 'SENT' || alert?.status === 'PARTIAL';
      const waitingSeconds = Math.round((now - row.assignedAt.getTime()) / 1000);
      const expiresInSeconds = row.offerExpiresAt
        ? Math.round((row.offerExpiresAt.getTime() - now) / 1000)
        : null;

      const reason = !hasContact
        ? 'NO_HOSPITAL_CONTACT'
        : !alert
          ? waitingSeconds > 20
            ? 'ALERT_NOT_RECORDED'
            : null
          : alert.status === 'FAILED'
            ? 'ALERT_FAILED'
            : alert.status === 'SKIPPED'
              ? (alert.channels[0]?.detail ?? 'ALERT_SKIPPED')
              : !notified
                ? 'ALERT_NOT_SENT'
                : null;

      return {
        assignmentId: row.assignmentId,
        requestId: row.requestId,
        hospitalName: row.hospital.name,
        severity: row.request.severity,
        assignedAt: row.assignedAt.toISOString(),
        waitingSeconds,
        expiresInSeconds,
        alertStatus: alert?.status ?? 'PENDING',
        notified,
        reason,
        channels: alert?.channels ?? [],
      };
    })
    .filter((entry) => Boolean(entry.reason))
    .slice(0, limit);
}

export function alertProviderStatus() {
  return {
    emailConfigured: emailProviderConfigured(),
    smsConfigured: smsProviderConfigured(),
    voiceConfigured: voiceProviderConfigured(),
  };
}
