import { NotificationChannel } from '@prisma/client';
import type { FieldError } from './ambulanceSearch';
import { BLOOD_GROUPS, type BloodGroup } from '../types';

type Result<T> =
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

/** E.164-ish or a plain 10-digit Indian mobile number, stored as typed. */
const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{5,18}$/;

export interface BloodBankInput {
  name: string;
  phone: string;
  address: string;
  city: string;
  lat: number;
  lon: number;
  notes: string | null;
}

export function validateBloodBank(body: unknown): Result<BloodBankInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const name = asText(input.name);
  if (name.length < 2 || name.length > 120) {
    errors.push({ field: 'name', message: 'Blood bank name must be 2-120 characters.' });
  }

  const phone = asText(input.phone);
  if (!PHONE_PATTERN.test(phone)) {
    errors.push({
      field: 'phone',
      message: 'Enter the blood bank phone number, e.g. +91 836 123 4567.',
    });
  }

  const address = asText(input.address);
  if (address.length < 3 || address.length > 200) {
    errors.push({ field: 'address', message: 'Address must be 3-200 characters.' });
  }

  const city = asText(input.city);
  if (city.length < 2 || city.length > 80) {
    errors.push({ field: 'city', message: 'City must be 2-80 characters.' });
  }

  const lat = asNumber(input.lat);
  const lon = asNumber(input.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push({ field: 'lat', message: 'Latitude must be between -90 and 90.' });
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    errors.push({ field: 'lon', message: 'Longitude must be between -180 and 180.' });
  }

  const notes = asText(input.notes);
  if (notes.length > 300) {
    errors.push({ field: 'notes', message: 'Notes must be 300 characters or fewer.' });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { name, phone, address, city, lat, lon, notes: notes || null },
  };
}

const ALL_CHANNELS: NotificationChannel[] = [
  NotificationChannel.EMAIL,
  NotificationChannel.SMS,
  NotificationChannel.PUSH,
];

function parseChannels(
  raw: unknown,
  errors: FieldError[],
): NotificationChannel[] {
  if (raw === undefined) return [...ALL_CHANNELS];
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push({
      field: 'channels',
      message: 'Choose at least one delivery channel (EMAIL, SMS or PUSH).',
    });
    return [];
  }
  const channels: NotificationChannel[] = [];
  for (const entry of raw) {
    const value = asText(entry).toUpperCase();
    const channel = (Object.values(NotificationChannel) as string[]).includes(value)
      ? (value as NotificationChannel)
      : null;
    if (!channel) {
      errors.push({ field: 'channels', message: 'Channels must be EMAIL, SMS or PUSH.' });
      return [];
    }
    if (!channels.includes(channel)) channels.push(channel);
  }
  return channels;
}

export interface BloodRequestInput {
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  note: string | null;
  channels: NotificationChannel[];
}

/** A shortage alert names the group needed; every patient receives it. */
export function validateBloodRequest(body: unknown): Result<BloodRequestInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const rawGroup = asText(input.bloodGroup).toUpperCase();
  const bloodGroup = BLOOD_GROUPS.find((group) => group === rawGroup) ?? null;
  if (!bloodGroup) {
    errors.push({
      field: 'bloodGroup',
      message: `Blood group must be one of ${BLOOD_GROUPS.join(', ')}.`,
    });
  }

  const unitsNeeded = asNumber(input.unitsNeeded);
  if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1 || unitsNeeded > 50) {
    errors.push({ field: 'unitsNeeded', message: 'Units needed must be a whole number from 1 to 50.' });
  }

  const note = asText(input.note);
  if (note.length > 300) {
    errors.push({ field: 'note', message: 'Note must be 300 characters or fewer.' });
  }

  const channels = parseChannels(input.channels, errors);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { bloodGroup: bloodGroup as BloodGroup, unitsNeeded, note: note || null, channels },
  };
}

export interface BankSmsInput {
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  note: string | null;
}

export function validateBankSms(body: unknown): Result<BankSmsInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];

  const rawGroup = asText(input.bloodGroup).toUpperCase();
  const bloodGroup = BLOOD_GROUPS.find((group) => group === rawGroup) ?? null;
  if (!bloodGroup) {
    errors.push({
      field: 'bloodGroup',
      message: `Blood group must be one of ${BLOOD_GROUPS.join(', ')}.`,
    });
  }

  const unitsNeeded = asNumber(input.unitsNeeded);
  if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1 || unitsNeeded > 50) {
    errors.push({ field: 'unitsNeeded', message: 'Units needed must be a whole number from 1 to 50.' });
  }

  const note = asText(input.note);
  if (note.length > 300) {
    errors.push({ field: 'note', message: 'Note must be 300 characters or fewer.' });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { bloodGroup: bloodGroup as BloodGroup, unitsNeeded, note: note || null },
  };
}

export type DonorResponse = 'ON_MY_WAY' | 'CANCELLED';

export function validateDonorResponse(body: unknown): Result<{ status: DonorResponse; note: string | null }> {
  const input = (body ?? {}) as Record<string, unknown>;
  const raw = asText(input.status).toUpperCase() || 'ON_MY_WAY';
  if (raw !== 'ON_MY_WAY' && raw !== 'CANCELLED') {
    return {
      ok: false,
      errors: [{ field: 'status', message: 'Status must be ON_MY_WAY or CANCELLED.' }],
    };
  }
  const note = asText(input.note);
  if (note.length > 300) {
    return {
      ok: false,
      errors: [{ field: 'note', message: 'Note must be 300 characters or fewer.' }],
    };
  }
  return { ok: true, value: { status: raw as DonorResponse, note: note || null } };
}
