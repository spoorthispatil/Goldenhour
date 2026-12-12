import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  createCampaign,
  listHospitalCampaigns,
} from '../services/campaignService';
import {
  campaignDeliveryReport,
  dispatchCampaign,
} from '../services/notificationService';
import {
  decidePrebooking,
  listHospitalPrebookings,
  PortalError,
} from '../services/prebookingService';
import { validateCampaign, validatePrebookingDecision } from '../validation/patient';
import {
  alertDeliverySummary,
  alertProviderStatus,
  listRecentHospitalAlerts,
  resendHospitalAlert,
} from '../notifications/hospitalAlerts';
import { prisma } from '../db/prisma';

export const hospitalPortalRouter = Router();

hospitalPortalRouter.use(requireAuth, requireRole('HOSPITAL'));

function sessionHospital(req: { authUser?: { hospitalId: string | null } }): string | null {
  return req.authUser?.hospitalId ?? null;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof PortalError) {
    res.status(error.status).json({
      status: 'error',
      code: error.code,
      message: error.message,
    });
    return true;
  }
  return false;
}

hospitalPortalRouter.get(
  '/prebookings',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const prebookings = await listHospitalPrebookings(hospitalId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ prebookings, count: prebookings.length });
  }),
);

hospitalPortalRouter.patch(
  '/prebookings/:prebookingId',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const validation = validatePrebookingDecision(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Choose a valid pre-booking action.',
        errors: validation.errors,
      });
      return;
    }

    const messages: Record<string, string> = {
      CONFIRM: 'Pre-booking confirmed and one bed reserved.',
      DECLINE: 'Pre-booking declined.',
      ADMIT: 'Patient admitted. The reserved bed is now occupied.',
      DISCHARGE: 'Patient discharged and the bed released.',
      APPROVE_CANCELLATION: 'Cancellation approved and the bed released.',
      REJECT_CANCELLATION:
        'Cancellation request rejected. The bed stays reserved for the patient.',
    };

    try {
      const prebooking = await decidePrebooking(
        hospitalId,
        req.params.prebookingId,
        validation.value.action,
      );
      res.json({
        status: 'updated',
        message: messages[validation.value.action],
        prebooking,
      });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);

/**
 * GET /api/hospital/alerts - where incoming-patient alerts are sent, plus
 * whether the email/SMS providers have keys configured on this server.
 */
hospitalPortalRouter.get(
  '/alerts',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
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
        staff: { select: { email: true, phone: true } },
      },
    });
    if (!hospital) {
      res.status(404).json({ status: 'error', code: 'HOSPITAL_NOT_FOUND', message: 'No hospital.' });
      return;
    }

    const staffEmailCount = hospital.staff.filter((staff) => staff.email).length;
    const staffPhoneCount = hospital.staff.filter((staff) => staff.phone).length;

    const rawTake = Number(req.query.take);
    const rawSkip = Number(req.query.skip);
    const channel = String(req.query.channel ?? '').toUpperCase();
    const status = String(req.query.status ?? '').toUpperCase();

    const history = await listRecentHospitalAlerts(hospitalId, {
      take: Number.isInteger(rawTake) && rawTake > 0 ? rawTake : 8,
      skip: Number.isInteger(rawSkip) && rawSkip > 0 ? rawSkip : 0,
      channel:
        channel === 'EMAIL' || channel === 'SMS' || channel === 'VOICE'
          ? channel
          : undefined,
      status:
        status === 'SENT' || status === 'SKIPPED' || status === 'FAILED'
          ? status
          : undefined,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      alertEmail: hospital.alertEmail,
      alertPhone: hospital.alertPhone,
      alertEmailMinSeverity: hospital.alertEmailMinSeverity,
      alertSmsMinSeverity: hospital.alertSmsMinSeverity,
      alertVoiceEnabled: hospital.alertVoiceEnabled,
      alertQuietStart: hospital.alertQuietStart,
      alertQuietEnd: hospital.alertQuietEnd,
      staffEmailCount,
      staffPhoneCount,
      emailFallback: hospital.alertEmail ? 'hospital' : 'staff-emails',
      phoneFallback: hospital.alertPhone ? 'hospital' : staffPhoneCount > 0 ? 'staff-phones' : 'none',
      providers: alertProviderStatus(),
      summary: await alertDeliverySummary(hospitalId),
      deliveries: history.deliveries,
      total: history.total,
      take: history.take,
      skip: history.skip,
    });
  }),
);

/** PATCH /api/hospital/alerts - set the hospital's alert email and phone. */
hospitalPortalRouter.patch(
  '/alerts',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }

    // Contacts and policy are independent: saving a severity threshold must
    // never blank out the address the alerts are sent to.
    const emailProvided = req.body?.alertEmail !== undefined;
    const phoneProvided = req.body?.alertPhone !== undefined;
    const rawEmail = typeof req.body?.alertEmail === 'string' ? req.body.alertEmail.trim() : '';
    const rawPhone = typeof req.body?.alertPhone === 'string' ? req.body.alertPhone.trim() : '';
    const errors: { field: string; message: string }[] = [];
    if (emailProvided && rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
      errors.push({ field: 'alertEmail', message: 'Enter a valid alert email address.' });
    }
    if (rawEmail.length > 160) {
      errors.push({ field: 'alertEmail', message: 'Email must be 160 characters or fewer.' });
    }
    if (phoneProvided && rawPhone && !/^\+?[0-9 ()-]{7,20}$/.test(rawPhone)) {
      errors.push({ field: 'alertPhone', message: 'Enter a valid phone number with country code.' });
    }
    if (errors.length > 0) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Check the alert contact details.',
        errors,
      });
      return;
    }

    const severities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
    type SeverityValue = (typeof severities)[number];
    function readSeverity(field: string, current: SeverityValue): SeverityValue {
      if (req.body?.[field] === undefined) return current;
      const value = String(req.body[field]).toUpperCase() as SeverityValue;
      if (!severities.includes(value)) {
        errors.push({ field, message: `Severity must be one of ${severities.join(', ')}.` });
        return current;
      }
      return value;
    }

    function readHour(field: string, current: number | null): number | null {
      const raw = req.body?.[field];
      if (raw === undefined) return current;
      if (raw === null || raw === '') return null;
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
        errors.push({ field, message: 'Quiet hours must be a whole hour between 0 and 23.' });
        return current;
      }
      return parsed;
    }

    const existing = await prisma.hospital.findUniqueOrThrow({
      where: { hospitalId },
      select: {
        alertEmailMinSeverity: true,
        alertSmsMinSeverity: true,
        alertVoiceEnabled: true,
        alertQuietStart: true,
        alertQuietEnd: true,
      },
    });

    const alertEmailMinSeverity = readSeverity('alertEmailMinSeverity', existing.alertEmailMinSeverity);
    const alertSmsMinSeverity = readSeverity('alertSmsMinSeverity', existing.alertSmsMinSeverity);
    const alertQuietStart = readHour('alertQuietStart', existing.alertQuietStart);
    const alertQuietEnd = readHour('alertQuietEnd', existing.alertQuietEnd);
    const alertVoiceEnabled =
      req.body?.alertVoiceEnabled === undefined
        ? existing.alertVoiceEnabled
        : Boolean(req.body.alertVoiceEnabled);

    if ((alertQuietStart === null) !== (alertQuietEnd === null)) {
      errors.push({
        field: 'alertQuietStart',
        message: 'Set both quiet-hour values, or clear both to disable quiet hours.',
      });
    }

    if (errors.length > 0) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Check the alert policy.',
        errors,
      });
      return;
    }

    const hospital = await prisma.hospital.update({
      where: { hospitalId },
      data: {
        ...(emailProvided ? { alertEmail: rawEmail || null } : {}),
        ...(phoneProvided ? { alertPhone: rawPhone || null } : {}),
        alertEmailMinSeverity,
        alertSmsMinSeverity,
        alertVoiceEnabled,
        alertQuietStart,
        alertQuietEnd,
      },
      select: {
        alertEmail: true,
        alertPhone: true,
        alertEmailMinSeverity: true,
        alertSmsMinSeverity: true,
        alertVoiceEnabled: true,
        alertQuietStart: true,
        alertQuietEnd: true,
      },
    });
    res.json({
      status: 'updated',
      message: 'Hospital alert settings saved.',
      ...hospital,
      providers: alertProviderStatus(),
    });
  }),
);

/**
 * POST /api/hospital/alerts/:assignmentId/resend - send this offer again.
 *
 * A failed email or a missed SMS should not leave the hospital relying on
 * someone happening to refresh the dashboard; staff can re-fire the alert and
 * the attempt is recorded as RESEND.
 */
hospitalPortalRouter.post(
  '/alerts/:assignmentId/resend',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }

    const result = await resendHospitalAlert(hospitalId, String(req.params.assignmentId));
    if (result.reason === 'ASSIGNMENT_NOT_FOUND') {
      res.status(404).json({
        status: 'error',
        code: 'ASSIGNMENT_NOT_FOUND',
        message: 'That offer does not belong to your hospital.',
      });
      return;
    }
    if (result.reason === 'ASSIGNMENT_CLOSED') {
      res.status(409).json({
        status: 'error',
        code: 'ASSIGNMENT_CLOSED',
        message: 'This offer is already answered or closed, so no alert was sent.',
      });
      return;
    }

    const sent = result.channels.filter((channel) => channel.status === 'SENT').length;
    res.json({
      status: result.status.toLowerCase(),
      message:
        sent > 0
          ? `Alert sent again on ${result.channels
              .filter((channel) => channel.status === 'SENT')
              .map((channel) => channel.channel.toLowerCase())
              .join(' and ')}.`
          : `No channel could send: ${result.reason ?? 'providers are not configured'}. The attempt is recorded.`,
      result,
    });
  }),
);

hospitalPortalRouter.get(
  '/campaigns',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const campaigns = await listHospitalCampaigns(hospitalId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ campaigns, count: campaigns.length });
  }),
);

hospitalPortalRouter.post(
  '/campaigns',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const validation = validateCampaign(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Some campaign details need correcting.',
        errors: validation.errors,
      });
      return;
    }

    const campaign = await createCampaign(
      hospitalId,
      req.authUser!.userId,
      validation.value,
    );
    const delivery = await dispatchCampaign(campaign.campaignId);
    res.status(201).json({
      status: 'created',
      message:
        validation.value.channels.length === 0
          ? 'Campaign published to the in-app notification feed.'
          : `Campaign published. ${delivery.sent} message(s) accepted, ${delivery.skipped} skipped and ${delivery.failed} failed.`,
      campaign,
      delivery,
    });
  }),
);

hospitalPortalRouter.get(
  '/campaigns/:campaignId/delivery',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    try {
      const report = await campaignDeliveryReport(hospitalId, req.params.campaignId);
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);
