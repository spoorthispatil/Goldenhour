import { Router } from 'express';
import { requireAuth } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { getMissionTracking, TrackingError } from '../services/trackingService';

export const trackingRouter = Router();

trackingRouter.use(requireAuth);

/**
 * GET /api/tracking/:requestId
 * Dispatchers see every mission; a patient only their own calls and hospital
 * staff only patients assigned to their hospital (scoped from the session).
 */
trackingRouter.get(
  '/:requestId',
  asyncHandler(async (req, res) => {
    const requestId = String(req.params.requestId ?? '').trim().toUpperCase();
    if (!/^REQ-[0-9]{4}-[0-9]{4}$/.test(requestId)) {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_REQUEST_ID',
        message: 'The request id must look like REQ-2026-0001.',
      });
      return;
    }

    try {
      const mission = await getMissionTracking(requestId, {
        userId: req.authUser!.userId,
        role: req.authUser!.role,
        hospitalId: req.authUser!.hospitalId,
        patientId: req.authUser!.patientId,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(mission);
    } catch (error) {
      if (error instanceof TrackingError) {
        res.status(error.status).json({
          status: 'error',
          code: error.code,
          message: error.message,
        });
        return;
      }
      throw error;
    }
  }),
);
