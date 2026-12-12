import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { listCaseActivity } from '../services/caseService';

export const caseRouter = Router();

caseRouter.use(requireAuth, requireRole('DISPATCHER'));

/** GET /api/cases/activity?limit=40 - newest events across every case. */
caseRouter.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const raw = req.query.limit === undefined ? 40 : Number(req.query.limit);
    if (!Number.isInteger(raw) || raw < 1 || raw > 100) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'limit must be a whole number between 1 and 100.',
      });
      return;
    }
    const events = await listCaseActivity(raw);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ events, count: events.length });
  }),
);
