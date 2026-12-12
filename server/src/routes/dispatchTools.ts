import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { GeocodeError, searchAddresses } from '../services/geocodeService';
import { estimateRoute, routingStatus } from '../services/routingService';

export const dispatchToolRouter = Router();

dispatchToolRouter.use(requireAuth, requireRole('DISPATCHER'));

function coordinate(value: unknown, min: number, max: number): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

/** GET /api/dispatch/route?fromLat=&fromLon=&toLat=&toLon= */
dispatchToolRouter.get(
  '/route',
  asyncHandler(async (req, res) => {
    const fromLat = coordinate(req.query.fromLat, -90, 90);
    const fromLon = coordinate(req.query.fromLon, -180, 180);
    const toLat = coordinate(req.query.toLat, -90, 90);
    const toLon = coordinate(req.query.toLon, -180, 180);
    if (fromLat === null || fromLon === null || toLat === null || toLon === null) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message:
          'Provide fromLat, fromLon, toLat and toLon. Latitudes are -90..90 and longitudes -180..180.',
      });
      return;
    }

    const route = await estimateRoute(
      { lat: fromLat, lon: fromLon },
      { lat: toLat, lon: toLon },
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from: { lat: fromLat, lon: fromLon },
      to: { lat: toLat, lon: toLon },
      route,
      providers: routingStatus(),
    });
  }),
);

/** GET /api/dispatch/geocode?q= - address search with manual fallback. */
dispatchToolRouter.get(
  '/geocode',
  asyncHandler(async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (query.length < 3 || query.length > 160) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Address search needs 3-160 characters.',
      });
      return;
    }

    try {
      const results = await searchAddresses(query);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ results, count: results.length, provider: 'nominatim' });
    } catch (error) {
      if (error instanceof GeocodeError) {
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
