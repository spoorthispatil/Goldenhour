import { AmbulanceStatus } from '@prisma/client';
import type { FieldError } from './ambulanceSearch';

export const REG_NO_PATTERN = /^[A-Z]{2}-[0-9]{2}-[A-Z]{1,3}-[0-9]{4}$/;
export const MAX_NAME = 100;
export const MAX_PHONE = 20;

export interface FleetUpdateInput {
  regNo?: string;
  lat?: number;
  lon?: number;
  status?: AmbulanceStatus;
  active?: boolean;
  driverName?: string | null;
  driverPhone?: string | null;
  paramedicName?: string | null;
  paramedicPhone?: string | null;
}

export type FleetValidation =
  | { ok: true; value: FleetUpdateInput }
  | { ok: false; errors: FieldError[] };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Empty strings clear a detail instead of storing a blank value. */
function optionalName(
  value: unknown,
  field: string,
  errors: FieldError[],
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const next = text(value);
  if (next.length < 2 || next.length > MAX_NAME) {
    errors.push({ field, message: `Use 2-${MAX_NAME} characters.` });
    return undefined;
  }
  return next;
}

function optionalPhone(
  value: unknown,
  field: string,
  errors: FieldError[],
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const next = text(value);
  if (!/^[+0-9][0-9 ()-]{5,19}$/.test(next)) {
    errors.push({
      field,
      message: 'Use a phone number of 6-20 digits, optionally with +, spaces, dashes or brackets.',
    });
    return undefined;
  }
  return next;
}

/**
 * PATCH /api/ambulances/:id. Every field is optional, but at least one must be
 * present; coordinates are validated as a pair so a vehicle can never move to a
 * half-updated position.
 */
export function validateFleetUpdate(body: unknown): FleetValidation {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const value: FleetUpdateInput = {};

  if (input.regNo !== undefined) {
    const regNo = text(input.regNo).toUpperCase();
    if (!REG_NO_PATTERN.test(regNo)) {
      errors.push({ field: 'regNo', message: 'Use a registration like KA-25-AB-4821.' });
    } else {
      value.regNo = regNo;
    }
  }

  const hasLat = input.lat !== undefined && input.lat !== null;
  const hasLon = input.lon !== undefined && input.lon !== null;
  if (hasLat !== hasLon) {
    errors.push({
      field: hasLat ? 'lon' : 'lat',
      message: 'Latitude and longitude must be sent together.',
    });
  } else if (hasLat && hasLon) {
    const lat = typeof input.lat === 'number' ? input.lat : Number(input.lat);
    const lon = typeof input.lon === 'number' ? input.lon : Number(input.lon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      errors.push({ field: 'lat', message: 'Latitude must be between -90 and 90.' });
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      errors.push({ field: 'lon', message: 'Longitude must be between -180 and 180.' });
    }
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      value.lat = lat;
      value.lon = lon;
    }
  }

  if (input.status !== undefined) {
    const raw = text(input.status).toUpperCase();
    if (!(Object.values(AmbulanceStatus) as string[]).includes(raw)) {
      errors.push({
        field: 'status',
        message: 'Status must be AVAILABLE, BUSY or OFFLINE.',
      });
    } else {
      value.status = raw as AmbulanceStatus;
    }
  }

  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') {
      errors.push({ field: 'active', message: 'active must be true or false.' });
    } else {
      value.active = input.active;
    }
  }

  const driverName = optionalName(input.driverName, 'driverName', errors);
  const driverPhone = optionalPhone(input.driverPhone, 'driverPhone', errors);
  const paramedicName = optionalName(input.paramedicName, 'paramedicName', errors);
  const paramedicPhone = optionalPhone(input.paramedicPhone, 'paramedicPhone', errors);
  if (driverName !== undefined) value.driverName = driverName;
  if (driverPhone !== undefined) value.driverPhone = driverPhone;
  if (paramedicName !== undefined) value.paramedicName = paramedicName;
  if (paramedicPhone !== undefined) value.paramedicPhone = paramedicPhone;

  if (errors.length > 0) return { ok: false, errors };
  if (Object.keys(value).length === 0) {
    return {
      ok: false,
      errors: [
        {
          field: 'body',
          message: 'Provide at least one field to update (status, active, location, crew or regNo).',
        },
      ],
    };
  }
  return { ok: true, value };
}

export type LocationValidation =
  | { ok: true; value: { lat: number; lon: number } }
  | { ok: false; errors: FieldError[] };

export function validateFleetLocation(body: unknown): LocationValidation {
  const input = (body ?? {}) as Record<string, unknown>;
  const lat = typeof input.lat === 'number' ? input.lat : Number(input.lat);
  const lon = typeof input.lon === 'number' ? input.lon : Number(input.lon);
  const errors: FieldError[] = [];
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push({ field: 'lat', message: 'Latitude must be between -90 and 90.' });
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    errors.push({ field: 'lon', message: 'Longitude must be between -180 and 180.' });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { lat, lon } };
}
