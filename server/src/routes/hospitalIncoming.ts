import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  AssignmentError,
  decideHospitalOffer,
  type AssignmentActor,
} from '../services/assignmentService';
import { emitRealtime } from '../realtime/realtime';
import { autoDispatchRequest } from '../services/autoDispatchService';

export const hospitalIncomingRouter = Router();

hospitalIncomingRouter.use(requireAuth, requireRole('HOSPITAL'));

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sendError(res: Response, error: unknown): boolean {
  if (error instanceof AssignmentError) {
    res.status(error.status).json({
      status: 'error',
      code: error.code,
      message: error.message,
    });
    return true;
  }
  return false;
}

/**
 * PATCH /api/hospital/incoming/:assignmentId/decision
 * Body: { action: 'ACCEPT' | 'DECLINE', note?: string }
 *
 * The hospital comes from the session. A staff account can only answer offers
 * addressed to its own hospital, and declining returns the call to the
 * dispatcher queue with the ambulance and bed released.
 */
hospitalIncomingRouter.patch(
  '/:assignmentId/decision',
  asyncHandler(async (req, res) => {
    const assignmentId = String(req.params.assignmentId ?? '').trim();
    if (!UUID_PATTERN.test(assignmentId)) {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_ASSIGNMENT_ID',
        message: 'The assignment id must be a UUID.',
      });
      return;
    }

    const action = String(req.body?.action ?? '').trim().toUpperCase();
    if (action !== 'ACCEPT' && action !== 'DECLINE') {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Action must be ACCEPT or DECLINE.',
        errors: [{ field: 'action', message: 'Action must be ACCEPT or DECLINE.' }],
      });
      return;
    }
    const note =
      typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (note.length > 300) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Give a note of 300 characters or fewer.',
        errors: [{ field: 'note', message: 'Note must be 300 characters or fewer.' }],
      });
      return;
    }

    const hospitalId = req.authUser!.hospitalId;
    if (!hospitalId) {
      res.status(403).json({
        status: 'error',
        code: 'NO_HOSPITAL',
        message: 'This account is not linked to a hospital.',
      });
      return;
    }

    const actor: AssignmentActor = {
      userId: req.authUser!.userId,
      name: req.authUser!.username,
    };

    try {
      const result = await decideHospitalOffer(
        assignmentId,
        hospitalId,
        action,
        note || null,
        actor,
      );
      emitRealtime({
        entity: 'assignment',
        action: action === 'DECLINE' ? 'closed' : 'updated',
        requestId: result.requestId,
        assignmentId: result.assignmentId,
        hospitalId: result.hospitalId,
      });
      emitRealtime({ entity: 'case', action: 'updated', requestId: result.requestId });
      emitRealtime({ entity: 'emergency', action: 'updated', requestId: result.requestId });
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId: result.hospitalId });

      // A decline releases the ambulance and bed and returns the call to the
      // queue; the automatic dispatcher immediately re-offers it to the next
      // best hospital that still has a free bed.
      if (result.status === 'declined') {
        const redispatch = await autoDispatchRequest(result.requestId, {
          excludeHospitalIds: [hospitalId],
          actor,
        });
        res.json({ ...result, redispatch });
        return;
      }

      res.json(result);
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);
