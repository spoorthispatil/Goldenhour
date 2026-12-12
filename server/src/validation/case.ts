import { CaseOutcome } from '@prisma/client';
import type { FieldError } from './ambulanceSearch';

export const CASE_OUTCOMES = Object.values(CaseOutcome);
export const MAX_OUTCOME_NOTE = 300;
export const MAX_REOPEN_REASON = 300;

export type CloseCaseInput = {
  outcome?: CaseOutcome;
  outcomeNotes?: string;
};

export type Validation<T> =
  | { ok: true; value: T }
  | { ok: false; errors: FieldError[] };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Optional on the API so older callers keep working; the desk asks for one. */
export function validateCloseCase(body: unknown): Validation<CloseCaseInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  const value: CloseCaseInput = {};

  if (input.outcome !== undefined && input.outcome !== null && input.outcome !== '') {
    const raw = text(input.outcome).toUpperCase();
    if (!CASE_OUTCOMES.includes(raw as CaseOutcome)) {
      errors.push({
        field: 'outcome',
        message: `Outcome must be one of ${CASE_OUTCOMES.join(', ')}.`,
      });
    } else {
      value.outcome = raw as CaseOutcome;
    }
  }

  if (input.outcomeNotes !== undefined && input.outcomeNotes !== null) {
    if (typeof input.outcomeNotes !== 'string') {
      errors.push({ field: 'outcomeNotes', message: 'Outcome notes must be text.' });
    } else {
      const notes = input.outcomeNotes.trim();
      if (notes.length > MAX_OUTCOME_NOTE) {
        errors.push({
          field: 'outcomeNotes',
          message: `Outcome notes must be at most ${MAX_OUTCOME_NOTE} characters.`,
        });
      } else if (notes) {
        value.outcomeNotes = notes;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value };
}

export function validateReopenCase(body: unknown): Validation<{ reason: string | null }> {
  const input = (body ?? {}) as Record<string, unknown>;
  if (input.reason === undefined || input.reason === null) {
    return { ok: true, value: { reason: null } };
  }
  if (typeof input.reason !== 'string') {
    return {
      ok: false,
      errors: [{ field: 'reason', message: 'Reason must be text.' }],
    };
  }
  const reason = input.reason.trim();
  if (reason.length > MAX_REOPEN_REASON) {
    return {
      ok: false,
      errors: [
        {
          field: 'reason',
          message: `Reason must be at most ${MAX_REOPEN_REASON} characters.`,
        },
      ],
    };
  }
  return { ok: true, value: { reason: reason || null } };
}

export function validateReassignment(body: unknown): Validation<{
  ambulanceId?: string;
  hospitalId?: string;
}> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  const value: { ambulanceId?: string; hospitalId?: string } = {};

  if (input.ambulanceId !== undefined) {
    const ambulanceId = text(input.ambulanceId);
    if (!/^AMB-[A-Z0-9]{6}$/.test(ambulanceId)) {
      errors.push({
        field: 'ambulanceId',
        message: 'The ambulance id must look like AMB-XXXXXX.',
      });
    } else {
      value.ambulanceId = ambulanceId;
    }
  }
  if (input.hospitalId !== undefined) {
    const hospitalId = text(input.hospitalId);
    if (hospitalId.length < 3 || hospitalId.length > 20) {
      errors.push({
        field: 'hospitalId',
        message: 'Choose a valid hospital.',
      });
    } else {
      value.hospitalId = hospitalId;
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  if (!value.ambulanceId && !value.hospitalId) {
    return {
      ok: false,
      errors: [
        {
          field: 'body',
          message: 'Provide a new ambulanceId or hospitalId (or both).',
        },
      ],
    };
  }
  return { ok: true, value };
}
