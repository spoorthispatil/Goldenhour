import { RequestStatus, UserRole } from '@prisma/client';
import { prisma } from '../db/prisma';
import { areaLabel } from '../utils/areas';
import { estimateRoute, type RouteEstimate } from './routingService';

export class TrackingError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TrackingError';
  }
}

export interface TrackingViewer {
  userId: string;
  role: UserRole;
  hospitalId: string | null;
  patientId: string | null;
}

export type TrackingPhase =
  | 'AWAITING_ASSIGNMENT'
  | 'TO_PATIENT'
  | 'TO_HOSPITAL'
  | 'CLOSED';

export interface MissionTracking {
  requestId: string;
  status: RequestStatus;
  severity: string;
  phase: TrackingPhase;
  active: boolean;
  missionStatus: 'ACTIVE' | 'COMPLETE' | 'WAITING';
  patient: { patientId: string; name: string; age: number };
  hospital: {
    hospitalId: string;
    name: string;
    area: string;
    lat: number;
    lon: number;
  } | null;
  ambulance: {
    ambulanceId: string;
    regNo: string;
    driverName: string | null;
    driverPhone: string | null;
    paramedicName: string | null;
    paramedicPhone: string | null;
    status: string;
    lat: number;
    lon: number;
    lastLocationAt: string | null;
    locationAgeSeconds: number | null;
    estimatedSpeedKmh: number;
  } | null;
  destination: {
    kind: 'PATIENT' | 'HOSPITAL';
    name: string;
    label: string;
    lat: number;
    lon: number;
  };
  route: RouteEstimate;
  etaMinutes: number;
  distanceKm: number;
  bedType: string | null;
  hospitalDecision: 'PENDING' | 'ACCEPTED' | 'DECLINED' | null;
  timestamps: {
    assignedAt: string | null;
    pickupAt: string | null;
    closedAt: string | null;
  };
  detail: string;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Chooses the destination and phase from the case lifecycle, not the client. */
export async function getMissionTracking(
  requestId: string,
  viewer: TrackingViewer,
): Promise<MissionTracking> {
  const request = await prisma.emergencyRequest.findUnique({
    where: { requestId },
    include: {
      patient: true,
      assignments: {
        orderBy: { assignedAt: 'desc' },
        take: 1,
        include: { ambulance: true, hospital: true },
      },
    },
  });
  if (!request) {
    throw new TrackingError(
      'REQUEST_NOT_FOUND',
      404,
      `No emergency request exists with id ${requestId}.`,
    );
  }

  const assignment = request.assignments[0] ?? null;

  if (viewer.role === UserRole.HOSPITAL) {
    if (!assignment || assignment.hospitalId !== viewer.hospitalId) {
      throw new TrackingError(
        'FORBIDDEN',
        403,
        'This patient is not assigned to your hospital.',
      );
    }
  } else if (viewer.role === UserRole.PATIENT) {
    if (
      request.raisedBy !== viewer.userId &&
      (!viewer.patientId || request.patientId !== viewer.patientId)
    ) {
      throw new TrackingError(
        'FORBIDDEN',
        403,
        'This call belongs to another patient.',
      );
    }
  } else if (viewer.role !== UserRole.DISPATCHER) {
    throw new TrackingError('FORBIDDEN', 403, 'This account cannot track missions.');
  }

  const closed = request.status === RequestStatus.CLOSED || Boolean(assignment?.closedAt);
  const phase: TrackingPhase = !assignment
    ? 'AWAITING_ASSIGNMENT'
    : closed
      ? 'CLOSED'
      : assignment.pickupAt
        ? 'TO_HOSPITAL'
        : 'TO_PATIENT';

  const hospital = assignment
    ? {
        hospitalId: assignment.hospital.hospitalId,
        name: assignment.hospital.name,
        area: areaLabel(assignment.hospital.lat, assignment.hospital.lon),
        lat: assignment.hospital.lat,
        lon: assignment.hospital.lon,
      }
    : null;

  const destination =
    phase === 'TO_PATIENT' || phase === 'AWAITING_ASSIGNMENT'
      ? {
          kind: 'PATIENT' as const,
          name: request.patient.name,
          label: areaLabel(request.lat, request.lon),
          lat: request.lat,
          lon: request.lon,
        }
      : hospital
        ? {
            kind: 'HOSPITAL' as const,
            name: hospital.name,
            label: hospital.area,
            lat: hospital.lat,
            lon: hospital.lon,
          }
        : {
            kind: 'PATIENT' as const,
            name: request.patient.name,
            label: areaLabel(request.lat, request.lon),
            lat: request.lat,
            lon: request.lon,
          };

  const origin = assignment
    ? { lat: assignment.ambulance.lat, lon: assignment.ambulance.lon }
    : { lat: request.lat, lon: request.lon };
  const route = await estimateRoute(origin, {
    lat: destination.lat,
    lon: destination.lon,
  });

  const estimatedSpeedKmh =
    route.durationMinutes > 0
      ? round(route.distanceKm / (route.durationMinutes / 60))
      : 0;
  const lastLocationAt = assignment?.ambulance.locationUpdatedAt ?? null;

  return {
    requestId: request.requestId,
    status: request.status,
    severity: request.severity,
    phase,
    active: !closed && Boolean(assignment),
    missionStatus: closed
      ? 'COMPLETE'
      : assignment
        ? 'ACTIVE'
        : 'WAITING',
    patient: {
      patientId: request.patient.patientId,
      name: request.patient.name,
      age: request.patient.age,
    },
    hospital,
    ambulance: assignment
      ? {
          ambulanceId: assignment.ambulance.ambulanceId,
          regNo: assignment.ambulance.regNo,
          driverName: assignment.ambulance.driverName,
          driverPhone: assignment.ambulance.driverPhone,
          paramedicName: assignment.ambulance.paramedicName,
          paramedicPhone: assignment.ambulance.paramedicPhone,
          status: assignment.ambulance.status,
          lat: assignment.ambulance.lat,
          lon: assignment.ambulance.lon,
          lastLocationAt: lastLocationAt?.toISOString() ?? null,
          locationAgeSeconds: lastLocationAt
            ? Math.max(0, Math.floor((Date.now() - lastLocationAt.getTime()) / 1000))
            : null,
          estimatedSpeedKmh,
        }
      : null,
    destination,
    route,
    etaMinutes: route.etaMinutes,
    distanceKm: route.distanceKm,
    bedType: assignment?.bedType ?? null,
    hospitalDecision: assignment?.hospitalDecision ?? null,
    timestamps: {
      assignedAt: assignment?.assignedAt.toISOString() ?? null,
      pickupAt: assignment?.pickupAt?.toISOString() ?? null,
      closedAt: assignment?.closedAt?.toISOString() ?? null,
    },
    detail:
      phase === 'TO_PATIENT'
        ? `Ambulance ${assignment?.ambulance.regNo ?? ''} is on the way to the patient.`
        : phase === 'TO_HOSPITAL'
          ? `Patient on board - ambulance is heading to ${hospital?.name ?? 'the hospital'}.`
          : phase === 'CLOSED'
            ? 'This mission is complete.'
            : 'Waiting for a dispatcher to assign an ambulance.',
  };
}
