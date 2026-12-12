import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  AccountError,
  decideStaffApproval,
  listPendingStaff,
} from '../services/accountService';
import { emitRealtime } from '../realtime/realtime';
import { validateApproval } from '../validation/account';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('DISPATCHER'));

function sendError(res: Response, error: unknown): boolean {
  if (error instanceof AccountError) {
    res.status(error.status).json({
      status: 'error',
      code: error.code,
      message: error.message,
    });
    return true;
  }
  return false;
}

/** GET /api/admin/staff - hospital staff accounts waiting for approval. */
adminRouter.get(
  '/staff',
  asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await listPendingStaff());
  }),
);

/** PATCH /api/admin/staff/:userId - approve or reject a pending staff account. */
adminRouter.patch(
  '/staff/:userId',
  asyncHandler(async (req, res) => {
    const userId = String(req.params.userId ?? '').trim();
    if (!/^USR-[A-Z0-9]{8}$/.test(userId)) {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_USER_ID',
        message: 'The user id must look like USR-XXXXXXXX.',
      });
      return;
    }

    const validation = validateApproval(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The approval action needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const result = await decideStaffApproval(
        userId,
        validation.value.action,
        req.authUser!.userId,
        validation.value.reason,
      );
      emitRealtime({ entity: 'account', action: 'updated' });
      res.json({ status: 'decided', ...result });
    } catch (error) {
      if (sendError(res, error)) return;
      throw error;
    }
  }),
);
