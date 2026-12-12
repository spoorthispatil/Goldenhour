import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { buildDriverReport, dayKey } from '../services/driverReportService';

export const reportRouter = Router();

reportRouter.use(requireAuth, requireRole('DISPATCHER'));

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const DAY_MS = 24 * 3600 * 1000;

function parseDay(value: unknown, endOfDay: boolean): Date | null {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return null;
  // Days are India calendar days (UTC+05:30).
  const date = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * GET /api/reports/driver-cases?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Cases handled by each ambulance driver, per date. Defaults to the last 7 days.
 */
reportRouter.get(
  '/driver-cases',
  asyncHandler(async (req, res) => {
    const today = dayKey(new Date());
    const toRaw = req.query.to ?? today;
    const to = parseDay(toRaw, true);
    const from = parseDay(
      req.query.from ?? dayKey(new Date((to ?? new Date()).getTime() - 6 * DAY_MS)),
      false,
    );

    if (!from || !to) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Dates must be written as YYYY-MM-DD.',
      });
      return;
    }
    if (from > to) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The start date must not be after the end date.',
      });
      return;
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: `Choose a range of at most ${MAX_RANGE_DAYS} days.`,
      });
      return;
    }

    const report = await buildDriverReport(from, to);
    res.setHeader('Cache-Control', 'no-store');
    res.json(report);
  }),
);
