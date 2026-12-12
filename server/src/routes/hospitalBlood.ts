import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  closeBloodRequest,
  createBloodBank,
  createBloodRequest,
  deleteBloodBank,
  listBloodBanks,
  listHospitalBloodRequests,
  sendBloodBankSms,
} from '../services/bloodService';
import { PortalError } from '../services/prebookingService';
import { validateBankSms, validateBloodBank, validateBloodRequest } from '../validation/blood';

export const hospitalBloodRouter = Router();

hospitalBloodRouter.use(requireAuth, requireRole('HOSPITAL'));

function sessionHospital(req: { authUser?: { hospitalId: string | null } }): string | null {
  return req.authUser?.hospitalId ?? null;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof PortalError) {
    res.status(error.status).json({ status: 'error', code: error.code, message: error.message });
    return true;
  }
  return false;
}

hospitalBloodRouter.get(
  '/blood/banks',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const payload = await listBloodBanks(hospitalId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  }),
);

hospitalBloodRouter.post(
  '/blood/banks',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const validation = validateBloodBank(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Some blood bank details need correcting.',
        errors: validation.errors,
      });
      return;
    }
    const bloodBank = await createBloodBank(hospitalId, validation.value);
    res.status(201).json({
      status: 'created',
      message: `${bloodBank.name} added to the blood bank directory.`,
      bloodBank,
    });
  }),
);

hospitalBloodRouter.delete(
  '/blood/banks/:bloodBankId',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    try {
      const result = await deleteBloodBank(hospitalId, req.params.bloodBankId);
      res.json({ status: 'removed', message: 'Blood bank removed from the directory.', ...result });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);

hospitalBloodRouter.post(
  '/blood/banks/:bloodBankId/sms',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const validation = validateBankSms(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Check the blood group and units before sending.',
        errors: validation.errors,
      });
      return;
    }
    try {
      const result = await sendBloodBankSms(hospitalId, req.params.bloodBankId, validation.value);
      res.json({ ...result, status: result.status, message: result.message });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);

hospitalBloodRouter.get(
  '/blood/requests',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const requests = await listHospitalBloodRequests(hospitalId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ requests, count: requests.length });
  }),
);

hospitalBloodRouter.post(
  '/blood/requests',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const validation = validateBloodRequest(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Check the blood group, units and channels.',
        errors: validation.errors,
      });
      return;
    }
    const payload = await createBloodRequest(hospitalId, req.authUser!.userId, validation.value);
    res.status(201).json({ status: 'created', ...payload });
  }),
);

hospitalBloodRouter.patch(
  '/blood/requests/:bloodRequestId',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospital(req);
    if (!hospitalId) {
      res.status(403).json({ status: 'error', code: 'NO_HOSPITAL', message: 'No hospital.' });
      return;
    }
    const action = typeof req.body?.action === 'string' ? req.body.action.toUpperCase() : '';
    if (action !== 'CLOSE') {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Action must be CLOSE.',
        errors: [{ field: 'action', message: 'Action must be CLOSE.' }],
      });
      return;
    }
    try {
      const result = await closeBloodRequest(hospitalId, req.params.bloodRequestId);
      res.json({
        ...result,
        status: 'closed',
        message: result.alreadyClosed
          ? 'That request was already closed.'
          : 'Blood request closed. Patients see it as fulfilled.',
      });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);
