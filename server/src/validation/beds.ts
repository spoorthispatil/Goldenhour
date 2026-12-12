import { BedType } from '@prisma/client';
import type { FieldError } from './ambulanceSearch';
import { MAX_TOTAL_BEDS } from './hospitalResources';

export const BED_TYPES = Object.values(BedType);
export const MAX_BED_ADD = 500;
export const MAX_BED_NOTE = 300;

export interface AddBedInput {
  bedType: BedType;
  count: number;
  note?: string;
}

export interface AdjustBedInput {
  totalBeds?: number;
  freeBeds?: number;
  note?: string;
}

export type BedValidation<T> =
  | { ok: true; value: T }
  | { ok: false; errors: FieldError[] };

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

export function parseBedType(value: unknown): BedType | null {
  const raw = asText(value).toUpperCase();
  return (BED_TYPES as string[]).includes(raw) ? (raw as BedType) : null;
}

function readNote(value: unknown, errors: FieldError[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    errors.push({ field: 'note', message: 'Note must be text.' });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_BED_NOTE) {
    errors.push({
      field: 'note',
      message: `Note must be at most ${MAX_BED_NOTE} characters.`,
    });
    return undefined;
  }
  return trimmed || undefined;
}

/** POST /api/hospital/beds - define a bed category and add its beds. */
export function validateAddBed(body: unknown): BedValidation<AddBedInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const bedType = parseBedType(input.bedType);
  if (!bedType) {
    errors.push({
      field: 'bedType',
      message: `Bed type must be one of ${BED_TYPES.join(', ')}.`,
    });
  }

  const count = asNumber(input.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_BED_ADD) {
    errors.push({
      field: 'count',
      message: `Add a whole number of beds between 1 and ${MAX_BED_ADD}.`,
    });
  }

  const note = readNote(input.note, errors);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { bedType: bedType as BedType, count, ...(note ? { note } : {}) },
  };
}

/** PATCH /api/hospital/beds/:bedType - correct capacity or occupancy. */
export function validateAdjustBed(body: unknown): BedValidation<AdjustBedInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const hasTotal = input.totalBeds !== undefined;
  const hasFree = input.freeBeds !== undefined;
  if (!hasTotal && !hasFree) {
    return {
      ok: false,
      errors: [
        {
          field: 'body',
          message: 'Provide totalBeds, freeBeds, or both.',
        },
      ],
    };
  }

  let totalBeds: number | undefined;
  if (hasTotal) {
    const value = asNumber(input.totalBeds);
    if (!Number.isInteger(value) || value < 0 || value > MAX_TOTAL_BEDS) {
      errors.push({
        field: 'totalBeds',
        message: `Total beds must be a whole number between 0 and ${MAX_TOTAL_BEDS}.`,
      });
    } else {
      totalBeds = value;
    }
  }

  let freeBeds: number | undefined;
  if (hasFree) {
    const value = asNumber(input.freeBeds);
    if (!Number.isInteger(value) || value < 0 || value > MAX_TOTAL_BEDS) {
      errors.push({
        field: 'freeBeds',
        message: `Free beds must be a whole number between 0 and ${MAX_TOTAL_BEDS}.`,
      });
    } else {
      freeBeds = value;
    }
  }

  const note = readNote(input.note, errors);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      ...(totalBeds !== undefined ? { totalBeds } : {}),
      ...(freeBeds !== undefined ? { freeBeds } : {}),
      ...(note ? { note } : {}),
    },
  };
}
