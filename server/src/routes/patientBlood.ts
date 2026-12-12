import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { listPatientBloodRequests, respondToBloodRequest } from '../services/bloodService';
import { PortalError } from '../services/prebookingService';
import { validateDonorResponse } from '../validation/blood';

export const patientBloodRouter = Router();

patientBloodRouter.use(requireAuth, requireRole('PATIENT'));

function sessionPatient(req: { authUser?: { patientId: string | null } }): string | null {
  return req.authUser?.patientId ?? null;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof PortalError) {
    res.status(error.status).json({ status: 'error', code: error.code, message: error.message });
    return true;
  }
  return false;
}

patientBloodRouter.get(
  '/blood/requests',
  asyncHandler(async (req, res) => {
    const patientId = sessionPatient(req);
    if (!patientId) {
      res.status(403).json({ status: 'error', code: 'NO_PATIENT', message: 'No patient record.' });
      return;
    }
    const requests = await listPatientBloodRequests(patientId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      requests,
      open: requests.filter((request) => request.status === 'OPEN').length,
    });
  }),
);

patientBloodRouter.post(
  '/blood/requests/:bloodRequestId/respond',
  asyncHandler(async (req, res) => {
    const patientId = sessionPatient(req);
    if (!patientId) {
      res.status(403).json({ status: 'error', code: 'NO_PATIENT', message: 'No patient record.' });
      return;
    }
    const validation = validateDonorResponse(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Check your response.',
        errors: validation.errors,
      });
      return;
    }
    try {
      const result = await respondToBloodRequest(
        patientId,
        req.params.bloodRequestId,
        validation.value.status,
        validation.value.note,
      );
      res.json({ status: 'responded', ...result });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);
