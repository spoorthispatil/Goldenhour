import { Router } from 'express';
import type { Response } from 'express';
import { requireAuth } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  AccountError,
  changePassword,
  getAccount,
  requestEmailVerification,
  updateProfile,
  verifyEmail,
} from '../services/accountService';
import {
  validateChangePassword,
  validateProfile,
  validateVerifyToken,
} from '../validation/account';

export const accountRouter = Router();

accountRouter.use(requireAuth);

function sendAccountError(res: Response, error: unknown): boolean {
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

/** GET /api/account - the signed-in user's profile and verification state. */
accountRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getAccount(req.authUser!.userId));
  }),
);

/** PATCH /api/account - edit full name and email. */
accountRouter.patch(
  '/',
  asyncHandler(async (req, res) => {
    const validation = validateProfile(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Some profile details need correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const result = await updateProfile(req.authUser!.userId, validation.value);
      res.json({ status: 'updated', ...result });
    } catch (error) {
      if (sendAccountError(res, error)) return;
      throw error;
    }
  }),
);

/** POST /api/account/change-password - current password required. */
accountRouter.post(
  '/change-password',
  asyncHandler(async (req, res) => {
    const validation = validateChangePassword(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The password change needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const result = await changePassword(
        req.authUser!.userId,
        validation.value.currentPassword,
        validation.value.newPassword,
      );
      res.json({ status: 'changed', ...result });
    } catch (error) {
      if (sendAccountError(res, error)) return;
      throw error;
    }
  }),
);

/** POST /api/account/email/verification - send (or re-send) the verify link. */
accountRouter.post(
  '/email/verification',
  asyncHandler(async (req, res) => {
    try {
      const result = await requestEmailVerification(req.authUser!.userId);
      res.json({ status: 'requested', ...result });
    } catch (error) {
      if (sendAccountError(res, error)) return;
      throw error;
    }
  }),
);

/** POST /api/account/email/verify - consume the token from the email. */
accountRouter.post(
  '/email/verify',
  asyncHandler(async (req, res) => {
    const validation = validateVerifyToken(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The verification token is not valid.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const result = await verifyEmail(req.authUser!.userId, validation.value.token);
      res.json({ status: 'verified', ...result });
    } catch (error) {
      if (sendAccountError(res, error)) return;
      throw error;
    }
  }),
);
