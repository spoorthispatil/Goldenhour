import {
  CampaignAudience,
  NotificationChannel,
  NotificationStatus,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../db/prisma';
import { PortalError } from './prebookingService';
import {
  maskEmail,
  maskPhone,
  sendEmail,
  sendPush,
  sendSms,
  type DeliveryResult,
} from '../notifications/providers';
import { mapWithConcurrency } from '../utils/concurrency';
import { POSTER_CID, posterAttachment, posterUrlPath, type EmailAttachment } from '../notifications/posters';

/**
 * Campaign delivery. The in-app feed is always written by creating the campaign
 * itself; this module fans it out to the channels the hospital selected and
 * records one Notification row per patient and channel so the hospital can see
 * exactly who was reached, skipped and why.
 */

export const RECIPIENT_LIMIT = 500;
/** How many recipients are contacted at once. Keeps provider fan-out bounded. */
const RECIPIENT_CONCURRENCY = 8;

export interface ChannelSummary {
  sent: number;
  skipped: number;
  failed: number;
}

export interface DeliverySummary {
  recipients: number;
  attempted: number;
  sent: number;
  skipped: number;
  failed: number;
  channels: Record<NotificationChannel, ChannelSummary>;
  skippedReasons: Record<string, number>;
  truncated: boolean;
}

const CHANNELS: NotificationChannel[] = [
  NotificationChannel.EMAIL,
  NotificationChannel.SMS,
  NotificationChannel.PUSH,
];

function emptyChannels(): Record<NotificationChannel, ChannelSummary> {
  return {
    EMAIL: { sent: 0, skipped: 0, failed: 0 },
    SMS: { sent: 0, skipped: 0, failed: 0 },
    PUSH: { sent: 0, skipped: 0, failed: 0 },
    // Campaigns never place calls; the key exists because the enum now has it.
    VOICE: { sent: 0, skipped: 0, failed: 0 },
  };
}

function emptySummary(): DeliverySummary {
  return {
    recipients: 0,
    attempted: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    channels: emptyChannels(),
    skippedReasons: {},
    truncated: false,
  };
}

function campaignAudienceWhere(campaign: {
  audience: CampaignAudience;
  audienceValue: string | null;
}): Prisma.PatientWhereInput {
  if (campaign.audience === CampaignAudience.CITY) {
    if (!campaign.audienceValue) return { patientId: { in: [] } };
    return { city: { equals: campaign.audienceValue, mode: 'insensitive' } };
  }
  if (campaign.audience === CampaignAudience.BLOOD_GROUP) {
    if (!campaign.audienceValue) return { patientId: { in: [] } };
    return { bloodGroup: campaign.audienceValue };
  }
  return {};
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function campaignMessage(campaign: {
  type: string;
  title: string;
  description: string;
  location: string;
  startsAt: Date;
  hospital: { name: string } | null;
}) {
  const kind = campaign.type === 'BLOOD_DONATION' ? 'Blood donation' : 'Organ donation';
  const when = campaign.startsAt.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
  const hospital = campaign.hospital?.name ?? 'GoldenHour hospital';
  const poster = posterAttachment(campaign.type);
  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 14px 4px 0;color:#64748B;white-space:nowrap"><b>${label}</b></td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`;
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#0B1522">',
    poster
      ? `<img src="cid:${POSTER_CID}" alt="${escapeHtml(kind)} campaign poster" style="display:block;width:100%;height:auto;border-radius:12px" />`
      : '',
    `<h2 style="margin:18px 0 6px;font-size:20px">${escapeHtml(campaign.title)}</h2>`,
    `<p style="margin:0 0 14px;line-height:1.55;color:#334155;white-space:pre-line">${escapeHtml(campaign.description)}</p>`,
    '<table style="font-size:14px;border-collapse:collapse">',
    row('When', when),
    row('Where', campaign.location),
    row('Organised by', hospital),
    '</table>',
    '<p style="margin:16px 0 0;font-size:13px;color:#64748B">Open GoldenHour and go to Notifications to see the camp and mark it read.</p>',
    '</div>',
  ].join('');
  return {
    subject: `${kind}: ${campaign.title}`,
    text: [
      campaign.description,
      '',
      `When: ${when}`,
      `Where: ${campaign.location}`,
      `Organised by: ${hospital}`,
      '',
      'Open GoldenHour and go to Notifications to see the camp and mark it read.',
    ].join('\n'),
    html,
    attachments: poster ? [poster] : [],
    pushBody: `${when} · ${campaign.location}`,
    pushUrl: '/patient/notifications',
    pushImage: posterUrlPath(campaign.type) ?? undefined,
  };
}

function record(
  summary: DeliverySummary,
  channel: NotificationChannel,
  result: DeliveryResult,
  skippedReasons: Record<string, number>,
): void {
  summary.attempted += 1;
  summary.channels[channel][result.status.toLowerCase() as 'sent' | 'skipped' | 'failed'] += 1;
  if (result.status === 'SENT') summary.sent += 1;
  if (result.status === 'FAILED') summary.failed += 1;
  if (result.status === 'SKIPPED') {
    summary.skipped += 1;
    const reason = result.detail ?? 'SKIPPED';
    skippedReasons[reason] = (skippedReasons[reason] ?? 0) + 1;
  }
}

interface Recipient {
  patientId: string;
  email: string | null;
  contact: string;
  notifyEmail: boolean;
  notifySms: boolean;
  notifyPush: boolean;
  pushSubscriptions: {
    subscriptionId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }[];
}

export interface OutboundMessage {
  subject: string;
  text: string;
  /** Optional rich email body and attachments (campaign posters). */
  html?: string;
  attachments?: EmailAttachment[];
  pushBody: string;
  pushUrl: string;
  pushImage?: string;
}

interface DeliveryTarget {
  campaignId?: string;
  bloodRequestId?: string;
}

function optedOut(provider: string): DeliveryResult {
  return { status: 'SKIPPED', provider, detail: 'PATIENT_OPTED_OUT' };
}

function missingContact(provider: string, detail: string): DeliveryResult {
  return { status: 'SKIPPED', provider, detail };
}

/**
 * Contacts every recipient in one channel pass, bounded to RECIPIENT_CONCURRENCY
 * recipients at a time, and records one Notification row per patient and channel.
 */
async function fanOut(
  recipients: Recipient[],
  channels: NotificationChannel[],
  message: OutboundMessage,
  target: DeliveryTarget,
): Promise<{ summary: DeliverySummary; rows: Prisma.NotificationCreateManyInput[] }> {
  const summary = emptySummary();
  const rows: Prisma.NotificationCreateManyInput[] = [];
  const smsText = `${message.subject}. ${message.pushBody}`.slice(0, 460);

  await mapWithConcurrency(recipients, RECIPIENT_CONCURRENCY, async (patient) => {
    for (const channel of CHANNELS) {
      if (!channels.includes(channel)) continue;

      let result: DeliveryResult;
      let destination: string | null = null;

      if (channel === NotificationChannel.EMAIL) {
        if (!patient.notifyEmail) {
          result = optedOut('resend');
        } else if (!patient.email) {
          result = missingContact('resend', 'MISSING_EMAIL');
        } else {
          destination = maskEmail(patient.email);
          result = await sendEmail({
            to: patient.email,
            subject: message.subject,
            text: message.text,
            html: message.html,
            attachments: message.attachments,
          });
        }
      } else if (channel === NotificationChannel.SMS) {
        if (!patient.notifySms) {
          result = optedOut('twilio');
        } else {
          destination = maskPhone(patient.contact);
          result = await sendSms({ to: patient.contact, text: smsText });
        }
      } else if (!patient.notifyPush) {
        result = optedOut('web-push');
      } else if (patient.pushSubscriptions.length === 0) {
        result = missingContact('web-push', 'NO_PUSH_SUBSCRIPTION');
      } else {
        destination = `${patient.pushSubscriptions.length} browser(s)`;
        result = await sendPush({
          subscriptions: patient.pushSubscriptions,
          title: message.subject,
          body: message.pushBody,
          reference: target.campaignId ?? target.bloodRequestId ?? 'goldenhour',
          url: message.pushUrl,
          image: message.pushImage,
        });
      }

      record(summary, channel, result, summary.skippedReasons);
      rows.push({
        campaignId: target.campaignId ?? null,
        bloodRequestId: target.bloodRequestId ?? null,
        patientId: patient.patientId,
        channel,
        status: result.status as NotificationStatus,
        destination,
        provider: result.provider,
        detail: result.detail,
        sentAt: result.status === 'SENT' ? new Date() : null,
      });
    }
  });

  return { summary, rows };
}

/** Publishes the campaign's outbound channels and returns a delivery summary. */
export async function dispatchCampaign(campaignId: string): Promise<DeliverySummary> {
  const campaign = await prisma.campaign.findUnique({
    where: { campaignId },
    include: { hospital: { select: { name: true } } },
  });
  if (!campaign) {
    throw new PortalError('CAMPAIGN_NOT_FOUND', 404, 'That campaign does not exist.');
  }

  const summary = emptySummary();
  if (campaign.channels.length === 0) return summary;

  const patients = await prisma.patient.findMany({
    where: campaignAudienceWhere(campaign),
    orderBy: { patientId: 'asc' },
    take: RECIPIENT_LIMIT + 1,
    select: {
      patientId: true,
      email: true,
      contact: true,
      notifyEmail: true,
      notifySms: true,
      notifyPush: true,
      pushSubscriptions: { select: { subscriptionId: true, endpoint: true, p256dh: true, auth: true } },
    },
  });

  const recipients = patients.slice(0, RECIPIENT_LIMIT);
  summary.truncated = patients.length > RECIPIENT_LIMIT;
  summary.recipients = recipients.length;

  const { summary: delivery, rows } = await fanOut(
    recipients,
    campaign.channels,
    campaignMessage(campaign),
    { campaignId: campaign.campaignId },
  );
  delivery.truncated = summary.truncated;
  delivery.recipients = summary.recipients;

  if (rows.length > 0) {
    await prisma.notification.createMany({ data: rows, skipDuplicates: true });
  }

  return delivery;
}

const recipientSelect = {
  patientId: true,
  email: true,
  contact: true,
  notifyEmail: true,
  notifySms: true,
  notifyPush: true,
  pushSubscriptions: {
    select: { subscriptionId: true, endpoint: true, p256dh: true, auth: true },
  },
} as const;

/**
 * Shortage alerts reach every registered patient, whatever their blood group:
 * the hospital states which group it needs and any donor may answer.
 */
export async function dispatchBloodRequest(bloodRequestId: string): Promise<DeliverySummary> {
  const request = await prisma.bloodRequest.findUnique({
    where: { bloodRequestId },
    include: { hospital: { select: { name: true, lat: true, lon: true } } },
  });
  if (!request) {
    throw new PortalError('BLOOD_REQUEST_NOT_FOUND', 404, 'That blood request does not exist.');
  }

  const summary = emptySummary();
  if (request.channels.length === 0) return summary;

  const patients = await prisma.patient.findMany({
    orderBy: { patientId: 'asc' },
    take: RECIPIENT_LIMIT + 1,
    select: recipientSelect,
  });

  const recipients = patients.slice(0, RECIPIENT_LIMIT);
  summary.truncated = patients.length > RECIPIENT_LIMIT;
  summary.recipients = recipients.length;

  const hospital = request.hospital.name;
  const units = `${request.unitsNeeded} unit${request.unitsNeeded === 1 ? '' : 's'}`;
  const message: OutboundMessage = {
    subject: `Urgent: ${request.bloodGroup} blood needed at ${hospital}`,
    text: [
      `${hospital} has a shortage of ${request.bloodGroup} blood and needs ${units}.`,
      request.note ? `Note: ${request.note}` : '',
      '',
      'If you can donate, open GoldenHour → Notifications and reply "I am on my way".',
      'Your blood group does not have to match this request to reply.',
      '',
      `Hospital location: ${request.hospital.lat.toFixed(4)}, ${request.hospital.lon.toFixed(4)}`,
    ]
      .filter((line) => line !== '')
      .join('\n'),
    pushBody: `${units} of ${request.bloodGroup} needed · ${hospital}`,
    pushUrl: '/patient/notifications',
  };

  const { summary: delivery, rows } = await fanOut(
    recipients,
    request.channels,
    message,
    { bloodRequestId: request.bloodRequestId },
  );
  delivery.truncated = summary.truncated;
  delivery.recipients = summary.recipients;

  if (rows.length > 0) {
    await prisma.notification.createMany({ data: rows, skipDuplicates: true });
  }

  return delivery;
}

export async function savePushSubscription(
  patientId: string,
  input: { endpoint: string; p256dh: string; auth: string },
) {
  // A browser endpoint is unique; re-subscribing (or signing in to the same
  // browser as another patient) moves it to the current patient.
  const saved = await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: { patientId, ...input },
    update: { patientId, p256dh: input.p256dh, auth: input.auth },
    select: { subscriptionId: true, endpoint: true, createdAt: true },
  });
  return {
    subscriptionId: saved.subscriptionId,
    endpointHost: new URL(saved.endpoint).host,
    createdAt: saved.createdAt.toISOString(),
  };
}

export async function removePushSubscription(patientId: string, endpoint: string) {
  const result = await prisma.pushSubscription.deleteMany({
    where: { patientId, endpoint },
  });
  return { removed: result.count };
}

export async function campaignDeliveryReport(hospitalId: string, campaignId: string) {
  const campaign = await prisma.campaign.findUnique({
    where: { campaignId },
    select: {
      campaignId: true,
      hospitalId: true,
      audience: true,
      audienceValue: true,
      channels: true,
    },
  });
  if (!campaign || campaign.hospitalId !== hospitalId) {
    throw new PortalError('CAMPAIGN_NOT_FOUND', 404, 'That campaign does not exist.');
  }

  const [rows, grouped] = await Promise.all([
    prisma.notification.findMany({
      where: { campaignId },
      orderBy: [{ createdAt: 'asc' }, { patientId: 'asc' }],
      take: 200,
      select: {
        notificationId: true,
        patientId: true,
        channel: true,
        status: true,
        destination: true,
        provider: true,
        detail: true,
        sentAt: true,
        patient: { select: { name: true } },
      },
    }),
    prisma.notification.groupBy({
      by: ['channel', 'status'],
      where: { campaignId },
      _count: { _all: true },
    }),
  ]);

  const summary = emptySummary();
  for (const group of grouped) {
    const channel = group.channel as NotificationChannel;
    const count = group._count._all;
    summary.channels[channel][group.status.toLowerCase() as 'sent' | 'skipped' | 'failed'] = count;
    summary.attempted += count;
    if (group.status === NotificationStatus.SENT) summary.sent += count;
    if (group.status === NotificationStatus.FAILED) summary.failed += count;
    if (group.status === NotificationStatus.SKIPPED) summary.skipped += count;
  }
  summary.recipients = new Set(rows.map((row) => row.patientId)).size;

  return {
    campaign,
    summary,
    notifications: rows.map((row) => ({
      notificationId: row.notificationId,
      patientId: row.patientId,
      patientName: row.patient.name,
      channel: row.channel,
      status: row.status,
      destination: row.destination,
      provider: row.provider,
      detail: row.detail,
      sentAt: row.sentAt?.toISOString() ?? null,
    })),
    truncated: rows.length === 200,
  };
}
