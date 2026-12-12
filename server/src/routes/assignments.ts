import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  AssignmentError,
  closeAssignment,
  createAssignment,
  listAssignments,
  markPatientPickedUp,
  reassignAssignment,
  type AssignmentActor,
} from '../services/assignmentService';
import { dispatcherAlertAttention, queueHospitalAlert } from '../notifications/hospitalAlerts';
import { emitRealtime } from '../realtime/realtime';
import { drainDispatchQueue } from '../services/autoDispatchService';
import { validateAssignment } from '../validation/assignment';
import { validateCloseCase, validateReassignment } from '../validation/case';

export const assignmentRouter = Router();

assignmentRouter.use(requireAuth, requireRole('DISPATCHER'));

function actorOf(req: { authUser?: { userId: string; username: string } }): AssignmentActor {
  return {
    userId: req.authUser!.userId,
    name: req.authUser!.username,
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sendAssignmentError(res: Parameters<Parameters<typeof asyncHandler>[0]>[1], error: unknown) {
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
 * POST /api/assignments
 * Body: { requestId, ambulanceId, hospitalId }
 */
assignmentRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const validation = validateAssignment(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The assignment request is not valid.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const assigned = await createAssignment(validation.value, actorOf(req));
      emitRealtime({
        entity: 'assignment',
        action: 'created',
        requestId: assigned.requestId,
        assignmentId: assigned.assignmentId,
        hospitalId: assigned.hospitalId,
      });
      emitRealtime({ entity: 'case', action: 'updated', requestId: assigned.requestId });
      // A desk assignment is a real incoming patient for that hospital too:
      // send the same email/SMS alert (recorded) without delaying the response.
      queueHospitalAlert(assigned.assignmentId, assigned.requestId);
      res.status(201).json({
        status: 'assigned',
        message: `Emergency ${assigned.requestId} offered to ${assigned.hospital.name} with ambulance ${assigned.ambulance.regNo}. Waiting for the hospital to accept.`,
        assignment: assigned,
      });
    } catch (error) {
      if (sendAssignmentError(res, error)) return;
      // Database backstop: the partial unique indexes.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        res.status(409).json({
          status: 'error',
          code: 'ALREADY_ASSIGNED',
          message:
            'That request already has an open assignment, or the ambulance was taken by another dispatcher. Reload the desk and try again.',
        });
        return;
      }
      throw error;
    }
  }),
);

/**
 * POST /api/assignments/:assignmentId/close
 * Body: { outcome?, outcomeNotes? }
 */
assignmentRouter.post(
  '/:assignmentId/close',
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

    const validation = validateCloseCase(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The case outcome needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const closed = await closeAssignment(assignmentId, validation.value, actorOf(req));
      // The patient has been dropped off, so the ambulance and bed are free:
      // any call still waiting is dispatched without a dispatcher action.
      void drainDispatchQueue().catch(() => undefined);
      emitRealtime({
        entity: 'assignment',
        action: 'closed',
        requestId: closed.requestId,
        assignmentId: closed.assignmentId,
        hospitalId: closed.hospital.hospitalId,
      });
      emitRealtime({ entity: 'case', action: 'closed', requestId: closed.requestId });
      res.json({
        status: 'closed',
        message: `Case ${closed.requestId} closed. Ambulance ${closed.ambulance.regNo} is ${closed.ambulance.status} and ${closed.hospital.name} has ${closed.hospital.freeBeds} free beds.`,
        assignment: closed,
      });
    } catch (error) {
      if (sendAssignmentError(res, error)) return;
      throw error;
    }
  }),
);

/** POST /api/assignments/:assignmentId/pickup - patient on board. */
assignmentRouter.post(
  '/:assignmentId/pickup',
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

    try {
      const pickup = await markPatientPickedUp(assignmentId, actorOf(req));
      emitRealtime({
        entity: 'assignment',
        action: 'updated',
        requestId: pickup.requestId,
        assignmentId: pickup.assignmentId,
      });
      emitRealtime({ entity: 'case', action: 'updated', requestId: pickup.requestId });
      res.json({ ...pickup });
    } catch (error) {
      if (sendAssignmentError(res, error)) return;
      throw error;
    }
  }),
);

/**
 * PATCH /api/assignments/:assignmentId/reassign
 * Body: { ambulanceId?, hospitalId? }
 *
 * Releases the current ambulance/bed and reserves the replacements without
 * sending the case back to the queue.
 */
assignmentRouter.patch(
  '/:assignmentId/reassign',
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

    const validation = validateReassignment(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The reassignment needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const reassigned = await reassignAssignment(
        assignmentId,
        validation.value,
        actorOf(req),
      );
      void drainDispatchQueue().catch(() => undefined);
      emitRealtime({
        entity: 'assignment',
        action: 'updated',
        requestId: reassigned.requestId,
        assignmentId: reassigned.assignmentId,
        hospitalId: reassigned.hospital.hospitalId,
      });
      emitRealtime({ entity: 'case', action: 'updated', requestId: reassigned.requestId });
      // Only a change of receiving hospital means a new incoming patient for
      // someone: swapping the crew alone must not re-alert the same hospital.
      if (reassigned.hospitalChanged) {
        queueHospitalAlert(reassigned.assignmentId, reassigned.requestId);
      }
      res.json({
        status: 'reassigned',
        message: `${reassigned.requestId} reassigned to ambulance ${reassigned.ambulance.regNo} and ${reassigned.hospital.name}.`,
        assignment: reassigned,
      });
    } catch (error) {
      if (sendAssignmentError(res, error)) return;
      throw error;
    }
  }),
);

assignmentRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 100 ? rawLimit : 20;
    const [assignments, attention] = await Promise.all([
      listAssignments(limit),
      dispatcherAlertAttention(),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ assignments, count: assignments.length, attention });
  }),
);
