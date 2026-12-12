import { AmbulanceStatus } from '@prisma/client';
import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  AmbulanceError,
  createAmbulance,
  listFleet,
  searchNearbyAmbulances,
  updateAmbulance,
  updateAmbulanceLocation,
} from '../services/ambulanceService';
import { emitRealtime } from '../realtime/realtime';
import { drainDispatchQueue } from '../services/autoDispatchService';
import { validateAmbulanceSearch } from '../validation/ambulanceSearch';
import { validateFleetLocation, validateFleetUpdate } from '../validation/fleet';

export const ambulanceRouter = Router();

function sendFleetError(res: Parameters<Parameters<typeof asyncHandler>[0]>[1], error: unknown) {
  if (error instanceof AmbulanceError) {
    res.status(error.status).json({
      status: 'error',
      code: error.code,
      message: error.message,
    });
    return true;
  }
  return false;
}

/** GET /api/ambulances - the whole fleet, including inactive vehicles. */
ambulanceRouter.get(
  '/',
  requireAuth,
  requireRole('DISPATCHER'),
  asyncHandler(async (_req, res) => {
    const fleet = await listFleet();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ fleet, count: fleet.length });
  }),
);

/** POST /api/ambulances - add a vehicle; the fleet starts empty. */
ambulanceRouter.post(
  '/',
  requireAuth,
  requireRole('DISPATCHER'),
  asyncHandler(async (req, res) => {
    const validation = validateFleetUpdate(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The ambulance details need correcting.',
        errors: validation.errors,
      });
      return;
    }

    const input = validation.value;
    const missing: { field: string; message: string }[] = [];
    if (!input.regNo) missing.push({ field: 'regNo', message: 'Registration number is required.' });
    if (input.lat === undefined) missing.push({ field: 'lat', message: 'Latitude is required.' });
    if (input.lon === undefined) missing.push({ field: 'lon', message: 'Longitude is required.' });
    if (missing.length > 0) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The ambulance details need correcting.',
        errors: missing,
      });
      return;
    }

    try {
      const ambulance = await createAmbulance({
        regNo: input.regNo!,
        lat: input.lat!,
        lon: input.lon!,
        status: input.status,
        driverName: input.driverName,
        driverPhone: input.driverPhone,
        paramedicName: input.paramedicName,
        paramedicPhone: input.paramedicPhone,
      });
      emitRealtime({ entity: 'ambulance', action: 'created', ambulanceId: ambulance.ambulanceId });
      res.status(201).json({
        status: 'created',
        message: `Ambulance ${ambulance.regNo} added to the fleet.`,
        ambulance,
      });
    } catch (error) {
      if (sendFleetError(res, error)) return;
      throw error;
    }
  }),
);

/** GET /api/ambulances/search - nearest AVAILABLE, active vehicles. */
ambulanceRouter.get(
  '/search',
  requireAuth,
  requireRole('DISPATCHER'),
  asyncHandler(async (req, res) => {
    const validation = validateAmbulanceSearch(req.query);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The ambulance search query is not valid.',
        errors: validation.errors,
      });
      return;
    }

    const outcome = await searchNearbyAmbulances(validation.value);
    res.setHeader('Cache-Control', 'no-store');

    if (!outcome.ok) {
      if (outcome.reason === 'NOT_FOUND') {
        res.status(404).json({
          status: 'error',
          code: 'REQUEST_NOT_FOUND',
          message: `No emergency request exists with id ${validation.value.requestId}.`,
        });
        return;
      }
      res.status(409).json({
        status: 'error',
        code: 'REQUEST_CLOSED',
        message: `Emergency ${validation.value.requestId} is closed; no ambulance search is needed.`,
      });
      return;
    }

    res.json(outcome.payload);
  }),
);

/**
 * PATCH /api/ambulances/:ambulanceId
 * Edit crew details, registration, coordinates or status, and deactivate or
 * reactivate a vehicle. A vehicle on an open case cannot be deactivated.
 */
ambulanceRouter.patch(
  '/:ambulanceId',
  requireAuth,
  requireRole('DISPATCHER'),
  asyncHandler(async (req, res) => {
    const ambulanceId = String(req.params.ambulanceId ?? '').trim();
    if (!/^AMB-[A-Z0-9]{6}$/.test(ambulanceId)) {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_AMBULANCE_ID',
        message: 'The ambulance id must look like AMB-XXXXXX.',
      });
      return;
    }

    const validation = validateFleetUpdate(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The fleet changes need correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const ambulance = await updateAmbulance(ambulanceId, validation.value);
      emitRealtime({ entity: 'ambulance', action: 'updated', ambulanceId });
      // A vehicle put back in service picks up the highest-priority waiting call.
      if (ambulance.status === AmbulanceStatus.AVAILABLE) {
        void drainDispatchQueue().catch(() => undefined);
      }
      res.json({
        status: 'updated',
        message: `${ambulance.regNo} updated${ambulance.active ? '' : ' and deactivated'}.`,
        ambulance,
      });
    } catch (error) {
      if (sendFleetError(res, error)) return;
      throw error;
    }
  }),
);

/**
 * PATCH /api/ambulances/:ambulanceId/location
 * Live GPS ping from the crew device. The new position is visible on the next
 * fleet refresh and on every ambulance search.
 */
ambulanceRouter.patch(
  '/:ambulanceId/location',
  requireAuth,
  requireRole('DISPATCHER'),
  asyncHandler(async (req, res) => {
    const ambulanceId = String(req.params.ambulanceId ?? '').trim();
    if (!/^AMB-[A-Z0-9]{6}$/.test(ambulanceId)) {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_AMBULANCE_ID',
        message: 'The ambulance id must look like AMB-XXXXXX.',
      });
      return;
    }

    const validation = validateFleetLocation(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The location needs correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const ambulance = await updateAmbulanceLocation(
        ambulanceId,
        validation.value.lat,
        validation.value.lon,
      );
      emitRealtime({ entity: 'ambulance', action: 'updated', ambulanceId });
      res.json({
        status: 'updated',
        message: `Live position for ${ambulance.regNo} updated to ${validation.value.lat.toFixed(
          4,
        )}, ${validation.value.lon.toFixed(4)}.`,
        ambulance,
      });
    } catch (error) {
      if (sendFleetError(res, error)) return;
      throw error;
    }
  }),
);

/** Status constants are imported for the exhaustive type check above. */
void AmbulanceStatus;
