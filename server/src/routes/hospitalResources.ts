import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  addBeds,
  adjustBeds,
  BedError,
  getBedInventory,
} from '../services/bedService';
import {
  deleteHospitalResource,
  getHospitalResources,
  getStockHistory,
  HospitalResourceError,
  importHospitalDataset,
  updateHospitalResources,
  type DeletableResourceKind,
  type ResourceActor,
} from '../services/hospitalResourcesService';
import { emitRealtime } from '../realtime/realtime';
import { BLOOD_GROUPS, type BloodGroup } from '../types';
import { parseBedType, validateAddBed, validateAdjustBed } from '../validation/beds';
import { validateHospitalDataset } from '../validation/hospitalDataset';
import { validateHospitalResources } from '../validation/hospitalResources';

export const hospitalResourceRouter = Router();

hospitalResourceRouter.use(requireAuth, requireRole('HOSPITAL'));

function sendBedError(res: Response, error: unknown): boolean {
  if (error instanceof BedError) {
    res.status(error.status).json({
      status: 'error',
      code: error.code,
      message: error.message,
    });
    return true;
  }
  return false;
}

/** GET /api/hospital/beds - typed capacity plus the append-only bed ledger. */
hospitalResourceRouter.get(
  '/beds',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }
    try {
      const inventory = await getBedInventory(hospitalId);
      res.setHeader('Cache-Control', 'no-store');
      res.json(inventory);
    } catch (error) {
      if (sendBedError(res, error)) return;
      throw error;
    }
  }),
);

/** POST /api/hospital/beds - define a bed category and add beds to it. */
hospitalResourceRouter.post(
  '/beds',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }
    const validation = validateAddBed(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The bed details need correcting.',
        errors: validation.errors,
      });
      return;
    }
    try {
      const inventory = await addBeds(hospitalId, validation.value, {
        userId: req.authUser!.userId,
        name: req.authUser!.username,
      });
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId });
      res.status(201).json({
        ...inventory,
        message: `${validation.value.count} ${validation.value.bedType.toLowerCase()} bed(s) added. Matching now sees the new capacity.`,
      });
    } catch (error) {
      if (sendBedError(res, error)) return;
      throw error;
    }
  }),
);

/** PATCH /api/hospital/beds/:bedType - correct capacity or mark beds free. */
hospitalResourceRouter.patch(
  '/beds/:bedType',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }
    const bedType = parseBedType(req.params.bedType);
    if (!bedType) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Unknown bed type.',
      });
      return;
    }
    const validation = validateAdjustBed(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The bed adjustment needs correcting.',
        errors: validation.errors,
      });
      return;
    }
    try {
      const inventory = await adjustBeds(hospitalId, bedType, validation.value, {
        userId: req.authUser!.userId,
        name: req.authUser!.username,
      });
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId });
      res.json({
        ...inventory,
        message: `${bedType} beds updated. The change is in the bed tracking ledger.`,
      });
    } catch (error) {
      if (sendBedError(res, error)) return;
      throw error;
    }
  }),
);

/** The hospital comes from the session; staff can never edit another hospital. */
function sessionHospitalId(req: { authUser?: { hospitalId: string | null } }) {
  return req.authUser?.hospitalId ?? null;
}

/** The staff member recorded on every movement and audit entry. */
function sessionActor(req: Request): ResourceActor {
  return {
    userId: req.authUser!.userId,
    username: req.authUser!.username,
  };
}

function sendNoHospital(res: Response) {
  res.status(403).json({
    status: 'error',
    code: 'NO_HOSPITAL',
    message: 'This hospital account is not linked to a hospital record.',
  });
}

/** Maps a service failure to a response; returns false for unexpected errors. */
function sendResourceError(res: Response, error: unknown): boolean {
  if (error instanceof HospitalResourceError) {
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
 * Shared handler for both removal routes: the resource kind and the already
 * validated name are the only differences between them.
 */
async function removeResource(
  req: Request,
  res: Response,
  kind: DeletableResourceKind,
  name: string,
) {
  const hospitalId = sessionHospitalId(req);
  if (!hospitalId) {
    sendNoHospital(res);
    return;
  }

  try {
    const payload = await deleteHospitalResource(
      hospitalId,
      kind,
      name,
      sessionActor(req),
    );
    emitRealtime({ entity: 'hospital', action: 'updated', hospitalId });
    res.json({
      ...payload,
      message: `${name} is no longer tracked for ${payload.hospital.name}. Matching no longer counts it as available.`,
    });
  } catch (error) {
    if (sendResourceError(res, error)) return;
    throw error;
  }
}

hospitalResourceRouter.get(
  '/resources',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }

    const payload = await getHospitalResources(hospitalId);
    res.setHeader('Cache-Control', 'no-store');
    if (!payload) {
      res.status(404).json({
        status: 'error',
        code: 'HOSPITAL_NOT_FOUND',
        message: `No hospital exists with id ${hospitalId}.`,
      });
      return;
    }
    res.json(payload);
  }),
);

hospitalResourceRouter.post(
  '/resources/import',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }

    const validation = validateHospitalDataset(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'The dataset has rows that need correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const payload = await importHospitalDataset(
        hospitalId,
        validation.value,
        sessionActor(req),
      );
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId });
      res.status(201).json({
        ...payload,
        message: `Dataset imported: ${payload.hospital.totalBeds} beds, ${payload.imported.bloodStock} blood groups and ${payload.imported.medicineStock} medicines.`,
      });
    } catch (error) {
      if (sendResourceError(res, error)) return;
      throw error;
    }
  }),
);

hospitalResourceRouter.delete(
  '/resources/blood/:group',
  asyncHandler(async (req, res) => {
    const group = String(req.params.group ?? '').trim().toUpperCase();
    if (!BLOOD_GROUPS.includes(group as BloodGroup)) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: `Blood group must be one of ${BLOOD_GROUPS.join(', ')}.`,
      });
      return;
    }
    await removeResource(req, res, 'blood', group);
  }),
);

hospitalResourceRouter.delete(
  '/resources/medicine/:medicine',
  asyncHandler(async (req, res) => {
    const medicine = String(req.params.medicine ?? '').trim();
    if (medicine.length < 1 || medicine.length > 80) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Medicine name must be 1-80 characters.',
      });
      return;
    }
    await removeResource(req, res, 'medicine', medicine);
  }),
);

/**
 * Newest stock movements and audit entries for the session's hospital. The
 * limit is small and clamped, so the history panel cannot page the whole ledger.
 */
hospitalResourceRouter.get(
  '/resources/history',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }

    const raw = req.query.limit === undefined ? 30 : Number(req.query.limit);
    if (!Number.isInteger(raw) || raw < 1 || raw > 100) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'limit must be a whole number between 1 and 100.',
      });
      return;
    }

    const history = await getStockHistory(hospitalId, raw);
    res.setHeader('Cache-Control', 'no-store');
    res.json(history);
  }),
);

hospitalResourceRouter.patch(
  '/resources',
  asyncHandler(async (req, res) => {
    const hospitalId = sessionHospitalId(req);
    if (!hospitalId) {
      sendNoHospital(res);
      return;
    }

    const validation = validateHospitalResources(req.body);
    if (!validation.ok) {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Some resource values need correcting.',
        errors: validation.errors,
      });
      return;
    }

    try {
      const payload = await updateHospitalResources(
        hospitalId,
        validation.value,
        sessionActor(req),
      );
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId });
      res.json({
        ...payload,
        message: `Resources updated for ${payload.hospital.name}. Readiness and bed availability use these values immediately.`,
      });
    } catch (error) {
      if (sendResourceError(res, error)) return;
      throw error;
    }
  }),
);
