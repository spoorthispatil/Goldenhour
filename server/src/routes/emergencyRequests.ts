import { RequestStatus, Severity } from '@prisma/client';
import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  createEmergencyRequest,
  listEmergencyRequests,
} from '../services/emergencyService';
import { listCaseHistory, reopenCase } from '../services/caseService';
import { autoDispatchRequest, drainDispatchQueue } from '../services/autoDispatchService';
import { emitRealtime } from '../realtime/realtime';
import { validateEmergencyRequest } from '../validation/emergency';
import { validateReopenCase } from '../validation/case';

export const emergencyRequestRouter = Router();

emergencyRequestRouter.use(requireAuth, requireRole('DISPATCHER'));

emergencyRequestRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const validation = validateEmergencyRequest(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Some details need correcting before this emergency can be queued.',
        errors: validation.errors,
      });
      return;
    }

    const created = await createEmergencyRequest(
      validation.value,
      req.authUser!.userId,
      undefined,
      req.authUser!.username,
    );

    emitRealtime({
      entity: 'emergency',
      action: 'created',
      requestId: created.requestId,
      severity: created.severity,
    });

    // Automatic dispatch runs on registration too: the call is queued first,
    // then the nearest free ambulance and a hospital with a free bed are
    // reserved without a dispatcher picking anything.
    const dispatch = await autoDispatchRequest(created.requestId, {
      actor: { userId: req.authUser!.userId, name: 'Auto dispatch' },
    });
    if (dispatch.status === 'NOT_QUEUED') {
      await drainDispatchQueue().catch(() => undefined);
    }

    res.status(201).json({
      status: 'created',
      message: `${dispatch.message}`,
      request: created,
      dispatch,
    });
  }),
);

emergencyRequestRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const limitParam = Number(req.query.limit);
    const limit = Number.isInteger(limitParam) && limitParam > 0 && limitParam <= 200 ? limitParam : 50;

    const rawStatus = typeof req.query.status === 'string' ? req.query.status : '';
    const rawSeverity =
      typeof req.query.severity === 'string' ? req.query.severity.toUpperCase() : '';

    const status = (Object.values(RequestStatus) as string[]).includes(rawStatus)
      ? (rawStatus as RequestStatus)
      : undefined;
    const severity = (Object.values(Severity) as string[]).includes(rawSeverity)
      ? (rawSeverity as Severity)
      : undefined;

    const requests = await listEmergencyRequests({ status, severity, limit });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ requests, count: requests.length });
  }),
);

/** GET /api/emergency-requests/:requestId/history - full case timeline. */
emergencyRequestRouter.get(
  '/:requestId/history',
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
    const history = await listCaseHistory(requestId);
    if (!history) {
      res.status(404).json({
        status: 'error',
        code: 'REQUEST_NOT_FOUND',
        message: `No emergency request exists with id ${requestId}.`,
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(history);
  }),
);

/** POST /api/emergency-requests/:requestId/reopen - closed case back to queue. */
emergencyRequestRouter.post(
  '/:requestId/reopen',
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
    const validation = validateReopenCase(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The reopen reason needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const result = await reopenCase(requestId, {
        userId: req.authUser!.userId,
        name: req.authUser!.username,
      }, validation.value.reason);
      emitRealtime({ entity: 'case', action: 'updated', requestId });
      emitRealtime({ entity: 'emergency', action: 'updated', requestId });
      res.json({ ...result, message: result.message });
    } catch (error) {
      if (error instanceof Error && 'status' in error) {
        const failure = error as { status: number; message: string; code?: string };
        res.status(failure.status).json({
          status: 'error',
          code: failure.code ?? 'CASE_ERROR',
          message: failure.message,
        });
        return;
      }
      throw error;
    }
  }),
);
