import { randomInt } from 'node:crypto';
import { AmbulanceStatus, Prisma, RequestStatus } from '@prisma/client';
import { prisma } from '../db/prisma';
import { AVERAGE_SPEED_KMH, haversineKm } from '../utils/geo';
import { mapWithConcurrency } from '../utils/concurrency';
import type { ValidatedAmbulanceSearch } from '../validation/ambulanceSearch';
import type { FleetUpdateInput } from '../validation/fleet';
import { areaLabel } from './dashboardService';
import { estimateRoute, type RouteEstimate } from './routingService';

export interface CrewDetails {
  driverName: string | null;
  driverPhone: string | null;
  paramedicName: string | null;
  paramedicPhone: string | null;
}

export interface AmbulanceCandidate {
  ambulanceId: string;
  regNo: string;
  status: AmbulanceStatus;
  location: { lat: number; lon: number; label: string };
  distanceKm: number;
  etaMinutes: number;
  isNearest: boolean;
  routing: RouteEstimate;
  crew: CrewDetails;
  lastLocationAt: string | null;
}

export interface AmbulanceSearchPayload {
  generatedAt: string;
  origin: { lat: number; lon: number; label: string };
  request: {
    requestId: string;
    patientName: string;
    patientAge: number;
    severity: string;
    status: string;
    area: string;
    waitingMinutes: number;
    bloodGroupNeeded: string | null;
    medicineNeeded: string | null;
  } | null;
  search: {
    method: 'road' | 'haversine' | 'mixed';
    speedKmh: number;
    limit: number;
    eligible: number;
    totalFleet: number;
    excluded: { BUSY: number; OFFLINE: number; INACTIVE: number };
    routingProvider: string;
    trafficConfigured: boolean;
  };
  ambulances: AmbulanceCandidate[];
}

export type AmbulanceSearchOutcome =
  | { ok: true; payload: AmbulanceSearchPayload }
  | { ok: false; reason: 'NOT_FOUND' | 'CLOSED' };

export class AmbulanceError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AmbulanceError';
  }
}

export interface CreateAmbulanceInput {
  regNo: string;
  lat: number;
  lon: number;
  status?: AmbulanceStatus;
  driverName?: string | null;
  driverPhone?: string | null;
  paramedicName?: string | null;
  paramedicPhone?: string | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = (length: number): string =>
  Array.from(
    { length },
    () => CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)],
  ).join('');

function crewOf(row: {
  driverName: string | null;
  driverPhone: string | null;
  paramedicName: string | null;
  paramedicPhone: string | null;
}): CrewDetails {
  return {
    driverName: row.driverName,
    driverPhone: row.driverPhone,
    paramedicName: row.paramedicName,
    paramedicPhone: row.paramedicPhone,
  };
}

/** Registers a vehicle in the fleet; no demo fleet is seeded. */
export async function createAmbulance(input: CreateAmbulanceInput) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ambulanceId = `AMB-${code(6)}`;
    try {
      const row = await prisma.ambulance.create({
        data: {
          ambulanceId,
          regNo: input.regNo,
          lat: input.lat,
          lon: input.lon,
          status: input.status ?? AmbulanceStatus.AVAILABLE,
          driverName: input.driverName ?? null,
          driverPhone: input.driverPhone ?? null,
          paramedicName: input.paramedicName ?? null,
          paramedicPhone: input.paramedicPhone ?? null,
          locationUpdatedAt: new Date(),
        },
      });
      return serializeAmbulance(row, null);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        String(error.meta?.target ?? '').includes('reg_no')
      ) {
        throw new AmbulanceError(
          'REG_NO_TAKEN',
          409,
          `Ambulance ${input.regNo} is already in the fleet.`,
        );
      }
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }
  throw new AmbulanceError(
    'ID_GENERATION_FAILED',
    503,
    'Could not allocate an ambulance id. Please try again.',
  );
}

function serializeAmbulance(
  row: {
    ambulanceId: string;
    regNo: string;
    lat: number;
    lon: number;
    status: AmbulanceStatus;
    active: boolean;
    driverName: string | null;
    driverPhone: string | null;
    paramedicName: string | null;
    paramedicPhone: string | null;
    locationUpdatedAt: Date | null;
  },
  openCase: { assignmentId: string; requestId: string } | null,
) {
  return {
    ambulanceId: row.ambulanceId,
    regNo: row.regNo,
    status: row.status,
    active: row.active,
    location: {
      lat: row.lat,
      lon: row.lon,
      label: areaLabel(row.lat, row.lon),
    },
    lastLocationAt: row.locationUpdatedAt?.toISOString() ?? null,
    crew: crewOf(row),
    openCase,
  };
}

export async function listFleet() {
  const rows = await prisma.ambulance.findMany({
    orderBy: [{ active: 'desc' }, { regNo: 'asc' }],
    include: {
      assignments: {
        where: { closedAt: null },
        select: { assignmentId: true, requestId: true },
        take: 1,
      },
    },
  });

  return rows.map((row) =>
    serializeAmbulance(row, row.assignments[0] ?? null),
  );
}

/**
 * Edits one vehicle. A vehicle with an open case cannot be deactivated or set
 * OFFLINE, because the assignment still needs it; the case must be reassigned
 * or closed first. Reactivating a vehicle makes it AVAILABLE again.
 */
export async function updateAmbulance(
  ambulanceId: string,
  input: FleetUpdateInput,
) {
  const current = await prisma.ambulance.findUnique({
    where: { ambulanceId },
    include: {
      assignments: {
        where: { closedAt: null },
        select: { assignmentId: true, requestId: true },
        take: 1,
      },
    },
  });
  if (!current) {
    throw new AmbulanceError(
      'AMBULANCE_NOT_FOUND',
      404,
      `No ambulance exists with id ${ambulanceId}.`,
    );
  }

  const openCase = current.assignments[0] ?? null;
  if (openCase && (input.active === false || input.status === AmbulanceStatus.OFFLINE)) {
    throw new AmbulanceError(
      'AMBULANCE_ON_CASE',
      409,
      `Ambulance ${current.regNo} is assigned to ${openCase.requestId}. Reassign or close that case before deactivating it.`,
    );
  }

  const data: Prisma.AmbulanceUpdateInput = {};
  if (input.regNo !== undefined) data.regNo = input.regNo;
  if (input.lat !== undefined && input.lon !== undefined) {
    data.lat = input.lat;
    data.lon = input.lon;
    data.locationUpdatedAt = new Date();
  }
  if (input.driverName !== undefined) data.driverName = input.driverName;
  if (input.driverPhone !== undefined) data.driverPhone = input.driverPhone;
  if (input.paramedicName !== undefined) data.paramedicName = input.paramedicName;
  if (input.paramedicPhone !== undefined) data.paramedicPhone = input.paramedicPhone;

  if (input.active === false) {
    data.active = false;
    data.status = AmbulanceStatus.OFFLINE;
  } else if (input.active === true) {
    data.active = true;
    if (!current.active && input.status === undefined) {
      data.status = AmbulanceStatus.AVAILABLE;
    }
  }
  if (input.status !== undefined) data.status = input.status;

  try {
    const updated = await prisma.ambulance.update({
      where: { ambulanceId },
      data,
    });
    return serializeAmbulance(updated, openCase);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new AmbulanceError(
        'REG_NO_TAKEN',
        409,
        `Ambulance ${input.regNo} is already in the fleet.`,
      );
    }
    throw error;
  }
}

/** Live GPS ping from the crew device. Updates coordinates and the timestamp. */
export async function updateAmbulanceLocation(
  ambulanceId: string,
  lat: number,
  lon: number,
) {
  const existing = await prisma.ambulance.findUnique({
    where: { ambulanceId },
    select: { ambulanceId: true },
  });
  if (!existing) {
    throw new AmbulanceError(
      'AMBULANCE_NOT_FOUND',
      404,
      `No ambulance exists with id ${ambulanceId}.`,
    );
  }

  const row = await prisma.ambulance.update({
    where: { ambulanceId },
    data: { lat, lon, locationUpdatedAt: new Date() },
    include: {
      assignments: {
        where: { closedAt: null },
        select: { assignmentId: true, requestId: true },
        take: 1,
      },
    },
  });
  return serializeAmbulance(row, row.assignments[0] ?? null);
}

const sum = (
  groups: { status: AmbulanceStatus; _count: { _all: number } }[],
  status: AmbulanceStatus,
): number => groups.find((group) => group.status === status)?._count._all ?? 0;

/**
 * Nearest AVAILABLE, active ambulances to the emergency. Straight-line
 * distance decides the shortlist and its order; the shortlisted vehicles are
 * then routed by road (TomTom with traffic when configured, otherwise OSRM)
 * so the distance and ETA shown to the dispatcher are road-based.
 */
export async function searchNearbyAmbulances(
  input: ValidatedAmbulanceSearch,
  now = Date.now(),
): Promise<AmbulanceSearchOutcome> {
  let origin = { lat: input.lat ?? 0, lon: input.lon ?? 0 };
  let request: AmbulanceSearchPayload['request'] = null;

  if (input.requestId) {
    const row = await prisma.emergencyRequest.findUnique({
      where: { requestId: input.requestId },
      include: { patient: true },
    });
    if (!row) return { ok: false, reason: 'NOT_FOUND' };
    if (row.status === RequestStatus.CLOSED) return { ok: false, reason: 'CLOSED' };

    origin = { lat: row.lat, lon: row.lon };
    request = {
      requestId: row.requestId,
      patientName: row.patient.name,
      patientAge: row.patient.age,
      severity: row.severity,
      status: row.status,
      area: areaLabel(row.lat, row.lon),
      waitingMinutes: Math.max(
        0,
        Math.floor((now - row.createdAt.getTime()) / 60_000),
      ),
      bloodGroupNeeded: row.bloodGroupNeeded,
      medicineNeeded: row.medicineNeeded,
    };
  }

  const [available, statusGroups, inactiveCount] = await Promise.all([
    prisma.ambulance.findMany({
      where: { status: AmbulanceStatus.AVAILABLE, active: true },
      orderBy: { regNo: 'asc' },
    }),
    prisma.ambulance.groupBy({
      by: ['status'],
      where: { active: true },
      _count: { _all: true },
    }),
    prisma.ambulance.count({ where: { active: false } }),
  ]);

  const shortlist = available
    .map((row) => {
      const distanceKm = haversineKm(origin, { lat: row.lat, lon: row.lon });
      return { row, straightLineKm: distanceKm };
    })
    .sort(
      (a, b) =>
        a.straightLineKm - b.straightLineKm ||
        a.row.regNo.localeCompare(b.row.regNo),
    )
    .slice(0, input.limit);

  const candidates = await mapWithConcurrency(shortlist, 4, async (entry, index) => {
    const estimate = await estimateRoute(origin, {
      lat: entry.row.lat,
      lon: entry.row.lon,
    });
    return {
      ambulanceId: entry.row.ambulanceId,
      regNo: entry.row.regNo,
      status: entry.row.status,
      location: {
        lat: entry.row.lat,
        lon: entry.row.lon,
        label: areaLabel(entry.row.lat, entry.row.lon),
      },
      distanceKm: estimate.distanceKm,
      etaMinutes: estimate.etaMinutes,
      isNearest: index === 0,
      routing: estimate,
      crew: crewOf(entry.row),
      lastLocationAt: entry.row.locationUpdatedAt?.toISOString() ?? null,
    } satisfies AmbulanceCandidate;
  });

  const roadCount = candidates.filter((row) => row.routing.source !== 'straight-line').length;
  const method =
    roadCount === 0 ? 'haversine' : roadCount === candidates.length ? 'road' : 'mixed';

  const busy = sum(statusGroups, AmbulanceStatus.BUSY);
  const offline = sum(statusGroups, AmbulanceStatus.OFFLINE);

  return {
    ok: true,
    payload: {
      generatedAt: new Date(now).toISOString(),
      origin: { ...origin, label: areaLabel(origin.lat, origin.lon) },
      request,
      search: {
        method,
        speedKmh: AVERAGE_SPEED_KMH,
        limit: input.limit,
        eligible: available.length,
        totalFleet: available.length + busy + offline,
        excluded: { BUSY: busy, OFFLINE: offline, INACTIVE: inactiveCount },
        routingProvider:
          candidates[0]?.routing.source === 'tomtom'
            ? 'tomtom'
            : candidates[0]?.routing.source === 'osrm'
              ? 'osrm'
              : 'straight-line',
        trafficConfigured: candidates.some((row) => row.routing.traffic.available),
      },
      ambulances: candidates,
    },
  };
}
