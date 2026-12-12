import type { FieldError } from './ambulanceSearch';
import { BLOOD_GROUPS, type BloodGroup } from '../types';

export const MAX_STOCK_UNITS = 9999;
export const MAX_TOTAL_BEDS = 20_000;
export const MAX_BLOOD_ENTRIES = 8;
export const MAX_MEDICINE_ENTRIES = 50;
export const MAX_STOCK_NOTE = 300;

export type StockChangeReason = 'RESTOCK' | 'USAGE' | 'CORRECTION';
export const STOCK_CHANGE_REASONS: StockChangeReason[] = [
  'RESTOCK',
  'USAGE',
  'CORRECTION',
];

export interface HospitalResourcesInput {
  totalBeds?: number;
  freeBeds?: number;
  bloodStock?: { group: BloodGroup; units?: number; minimum?: number }[];
  medicineStock?: { medicine: string; units?: number; minimum?: number }[];
  /** Why the stock count changed; recorded on every movement row. */
  reason?: StockChangeReason;
  /** Free-text detail stored with the movements and the audit entry. */
  note?: string;
}

export type HospitalResourcesValidation =
  | { ok: true; value: HospitalResourcesInput }
  | { ok: false; errors: FieldError[] };

function asNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Parses an optional 0-9999 whole number; 'invalid' means it was provided badly. */
function optionalUnits(value: unknown): number | undefined | 'invalid' {
  if (value === undefined || value === null) return undefined;
  const parsed = asNumber(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_STOCK_UNITS) {
    return 'invalid';
  }
  return parsed;
}

/**
 * Shape and range validation for hospital resource edits. Cross-record rules
 * (free beds must not exceed the hospital's total, a medicine must already be
 * tracked) are enforced in the service, where the hospital row is locked.
 *
 * Each stock row accepts `units`, `minimum`, or both. Sending only `minimum`
 * changes the low-stock threshold without inventing a stock movement.
 */
export function validateHospitalResources(body: unknown): HospitalResourcesValidation {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const hasTotalBeds = input.totalBeds !== undefined;
  const hasFreeBeds = input.freeBeds !== undefined;
  const hasBlood = input.bloodStock !== undefined;
  const hasMedicine = input.medicineStock !== undefined;
  if (!hasTotalBeds && !hasFreeBeds && !hasBlood && !hasMedicine) {
    errors.push({
      field: 'body',
      message: 'Provide totalBeds, freeBeds, bloodStock or medicineStock.',
    });
    return { ok: false, errors };
  }

  let totalBeds: number | undefined;
  if (hasTotalBeds) {
    const value = asNumber(input.totalBeds);
    if (input.totalBeds === null || !Number.isFinite(value)) {
      errors.push({ field: 'totalBeds', message: 'Total beds must be a number.' });
    } else if (!Number.isInteger(value)) {
      errors.push({ field: 'totalBeds', message: 'Total beds must be a whole number.' });
    } else if (value < 1 || value > MAX_TOTAL_BEDS) {
      errors.push({
        field: 'totalBeds',
        message: `Total beds must be between 1 and ${MAX_TOTAL_BEDS}.`,
      });
    } else {
      totalBeds = value;
    }
  }

  let freeBeds: number | undefined;
  if (hasFreeBeds) {
    const value = asNumber(input.freeBeds);
    if (input.freeBeds === null || !Number.isFinite(value)) {
      errors.push({ field: 'freeBeds', message: 'Free beds must be a number.' });
    } else if (!Number.isInteger(value)) {
      errors.push({ field: 'freeBeds', message: 'Free beds must be a whole number.' });
    } else if (value < 0) {
      errors.push({ field: 'freeBeds', message: 'Free beds cannot be negative.' });
    } else {
      freeBeds = value;
    }
  }

  let reason: StockChangeReason | undefined;
  if (input.reason !== undefined && input.reason !== null) {
    const raw = asText(input.reason).toUpperCase();
    if (!STOCK_CHANGE_REASONS.includes(raw as StockChangeReason)) {
      errors.push({
        field: 'reason',
        message: `Reason must be one of ${STOCK_CHANGE_REASONS.join(', ')}.`,
      });
    } else {
      reason = raw as StockChangeReason;
    }
  }

  let note: string | undefined;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') {
      errors.push({ field: 'note', message: 'Note must be text.' });
    } else {
      const trimmed = input.note.trim();
      if (trimmed.length > MAX_STOCK_NOTE) {
        errors.push({
          field: 'note',
          message: `Note must be at most ${MAX_STOCK_NOTE} characters.`,
        });
      } else if (trimmed.length > 0) {
        note = trimmed;
      }
    }
  }

  let bloodStock: HospitalResourcesInput['bloodStock'];
  if (hasBlood) {
    if (!Array.isArray(input.bloodStock)) {
      errors.push({ field: 'bloodStock', message: 'Blood stock must be a list.' });
    } else if (input.bloodStock.length > MAX_BLOOD_ENTRIES) {
      errors.push({
        field: 'bloodStock',
        message: `At most ${MAX_BLOOD_ENTRIES} blood groups can be sent.`,
      });
    } else {
      const seen = new Set<string>();
      const parsed: { group: BloodGroup; units?: number; minimum?: number }[] = [];
      input.bloodStock.forEach((entry, index) => {
        const row = (entry ?? {}) as Record<string, unknown>;
        const rawGroup = asText(row.group).toUpperCase();
        const group = BLOOD_GROUPS.find((value) => value === rawGroup);
        const field = `bloodStock[${rawGroup || index}]`;

        if (!group) {
          errors.push({
            field,
            message: `Blood group must be one of ${BLOOD_GROUPS.join(', ')}.`,
          });
          return;
        }
        if (seen.has(group)) {
          errors.push({ field, message: `${group} appears more than once.` });
          return;
        }
        seen.add(group);

        const units = optionalUnits(row.units);
        const minimum = optionalUnits(row.minimum);
        if (units === 'invalid') {
          errors.push({
            field,
            message: `${group} units must be a whole number between 0 and ${MAX_STOCK_UNITS}.`,
          });
          return;
        }
        if (minimum === 'invalid') {
          errors.push({
            field,
            message: `${group} minimum must be a whole number between 0 and ${MAX_STOCK_UNITS}.`,
          });
          return;
        }
        if (units === undefined && minimum === undefined) {
          errors.push({
            field,
            message: `${group} needs units or a minimum.`,
          });
          return;
        }
        parsed.push({
          group,
          ...(units !== undefined ? { units } : {}),
          ...(minimum !== undefined ? { minimum } : {}),
        });
      });
      bloodStock = parsed;
    }
  }

  let medicineStock: HospitalResourcesInput['medicineStock'];
  if (hasMedicine) {
    if (!Array.isArray(input.medicineStock)) {
      errors.push({
        field: 'medicineStock',
        message: 'Medicine stock must be a list.',
      });
    } else if (input.medicineStock.length > MAX_MEDICINE_ENTRIES) {
      errors.push({
        field: 'medicineStock',
        message: `At most ${MAX_MEDICINE_ENTRIES} medicines can be sent.`,
      });
    } else {
      const seen = new Set<string>();
      const parsed: { medicine: string; units?: number; minimum?: number }[] = [];
      input.medicineStock.forEach((entry, index) => {
        const row = (entry ?? {}) as Record<string, unknown>;
        const medicine = asText(row.medicine);
        const field = `medicineStock[${medicine || index}]`;

        if (medicine.length < 3 || medicine.length > 80) {
          errors.push({
            field,
            message: 'Medicine name must be 3-80 characters.',
          });
          return;
        }
        const key = medicine.toLowerCase();
        if (seen.has(key)) {
          errors.push({ field, message: `${medicine} appears more than once.` });
          return;
        }
        seen.add(key);

        const units = optionalUnits(row.units);
        const minimum = optionalUnits(row.minimum);
        if (units === 'invalid') {
          errors.push({
            field,
            message: `${medicine} units must be a whole number between 0 and ${MAX_STOCK_UNITS}.`,
          });
          return;
        }
        if (minimum === 'invalid') {
          errors.push({
            field,
            message: `${medicine} minimum must be a whole number between 0 and ${MAX_STOCK_UNITS}.`,
          });
          return;
        }
        if (units === undefined && minimum === undefined) {
          errors.push({
            field,
            message: `${medicine} needs units or a minimum.`,
          });
          return;
        }
        parsed.push({
          medicine,
          ...(units !== undefined ? { units } : {}),
          ...(minimum !== undefined ? { minimum } : {}),
        });
      });
      medicineStock = parsed;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: { totalBeds, freeBeds, bloodStock, medicineStock, reason, note },
  };
}
