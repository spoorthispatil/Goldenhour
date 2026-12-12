import { AmbulanceStatus, RequestStatus } from '@prisma/client';
import { autoDispatchEnabled } from '../config/env';
import { prisma } from '../db/prisma';
import { haversineKm } from '../utils/geo';
import { emitRealtime } from '../realtime/realtime';
import { queueHospitalAlert } from '../notifications/hospitalAlerts';
import { rankRequests } from './priorityQueue';
import { rankHospitals, scoreHospital, type HospitalReadiness } from './readinessService';
import {
  AssignmentError,
  createAssignment,
  type AssignmentActor,
} from './assignmentService';

/**
 * Automatic dispatch.
 *
 * A patient call is picked up the moment it is created: the nearest AVAILABLE
 * ambulance and the best-scoring hospital that still has a free bed are chosen
 * with the same rules the dispatcher desk uses, and the assignment is written
 * through createAssignment so every lock, bed reservation and case event is
 * identical to a manual dispatch. When nothing is free the call stays QUEUED
 * and the patient is told it is waiting; the queue is drained again whenever an
 * ambulance or bed is released.
 */

export type AutoDispatchStatus =
  | 'ASSIGNED'
  | 'WAITING_FOR_AMBULANCE'
  | 'WAITING_FOR_BED'
  | 'NOT_QUEUED'
  | 'NOT_FOUND'
  | 'DISABLED';

export interface AutoDispatchResult {
  status: AutoDispatchStatus;
  requestId: string;
  assignmentId?: string;
  ambulanceRegNo?: string;
  hospitalName?: string;
  distanceKm?: number;
  etaMinutes?: number;
  message: string;
}

interface Options {
  /** Hospitals already offered and declined for this call. */
  excludeHospitalIds?: string[];
  actor?: AssignmentActor;
}

function autoActor(userId: string): AssignmentActor {
  return { userId, name: 'Auto dispatch' };
}

function waitingForAmbulance(requestId: string): AutoDispatchResult {
  return {
    status: 'WAITING_FOR_AMBULANCE',
    requestId,
    message:
      `No ambulance is free right now. ${requestId} stays in the priority queue and will be dispatched automatically as soon as one becomes available.`,
  };
}

export async function autoDispatchRequest(
  requestId: string,
  options: Options = {},
): Promise<AutoDispatchResult> {
  if (!autoDispatchEnabled()) {
    return {
      status: 'DISABLED',
      requestId,
      message: `Automatic dispatch is switched off; ${requestId} is waiting for a dispatcher.`,
    };
  }

  const request = await prisma.emergencyRequest.findUnique({
    where: { requestId },
    include: {
      patient: true,
      assignments: { where: { closedAt: null }, select: { assignmentId: true } },
    },
  });

  if (!request) {
    return { status: 'NOT_FOUND', requestId, message: `No emergency request exists with id ${requestId}.` };
  }
  if (request.status !== RequestStatus.QUEUED || request.assignments.length > 0) {
    return {
      status: 'NOT_QUEUED',
      requestId,
      assignmentId: request.assignments[0]?.assignmentId,
      message: `Emergency ${requestId} is ${request.status}, so it does not need automatic dispatch.`,
    };
  }

  const origin = { lat: request.lat, lon: request.lon };
  const actor = options.actor ?? autoActor(request.raisedBy);

  // Hospitals that already declined or ignored this call stay out of every
  // future offer, not just the retry triggered by the decline itself.
  const declined = await prisma.requestHospitalDecline.findMany({
    where: { requestId },
    select: { hospitalId: true },
  });
  const excluded = new Set([
    ...(options.excludeHospitalIds ?? []),
    ...declined.map((row) => row.hospitalId),
  ]);

  const [available, hospitals] = await Promise.all([
    prisma.ambulance.findMany({
      where: { status: AmbulanceStatus.AVAILABLE, active: true },
    }),
    prisma.hospital.findMany({
      where: { freeBeds: { gt: 0 } },
      include: { bloodStock: true, medicineStock: true },
    }),
  ]);

  if (available.length === 0) return waitingForAmbulance(requestId);

  const ambulanceOrder = available
    .map((ambulance) => ({
      ambulance,
      distanceKm: haversineKm(origin, { lat: ambulance.lat, lon: ambulance.lon }),
    }))
    .sort(
      (a, b) =>
        a.distanceKm - b.distanceKm || a.ambulance.regNo.localeCompare(b.ambulance.regNo),
    )
    .slice(0, 4);

  const hospitalOrder: HospitalReadiness[] = rankHospitals(
    hospitals
      .filter((hospital) => !excluded.has(hospital.hospitalId))
      .map((hospital) =>
        scoreHospital(hospital, {
          requestId: request.requestId,
          lat: request.lat,
          lon: request.lon,
          bloodGroupNeeded: request.bloodGroupNeeded,
          medicineNeeded: request.medicineNeeded,
        }),
      ),
  ).slice(0, 4);

  if (hospitalOrder.length === 0) {
    return {
      status: 'WAITING_FOR_BED',
      requestId,
      message: `No hospital has a free bed for ${requestId} right now. The call stays queued and will be dispatched automatically when a bed is released.`,
    };
  }

  let lastError: unknown = null;

  for (const ambulance of ambulanceOrder) {
    for (const hospital of hospitalOrder) {
      try {
        const assigned = await createAssignment(
          { requestId, ambulanceId: ambulance.ambulance.ambulanceId, hospitalId: hospital.hospitalId },
          actor,
        );
        emitRealtime({
          entity: 'assignment',
          action: 'created',
          requestId,
          assignmentId: assigned.assignmentId,
          hospitalId: assigned.hospitalId,
        });
        emitRealtime({ entity: 'case', action: 'updated', requestId });
        emitRealtime({ entity: 'emergency', action: 'updated', requestId });
        emitRealtime({ entity: 'hospital', action: 'updated', hospitalId: assigned.hospitalId });
        // The in-app card is already live. The real email/SMS alert is sent in
        // the background and recorded in hospital_alert_delivery, so a slow
        // provider can never delay the patient's call or the dispatcher.
        queueHospitalAlert(assigned.assignmentId, requestId);
        return {
          status: 'ASSIGNED',
          requestId,
          assignmentId: assigned.assignmentId,
          ambulanceRegNo: assigned.ambulance.regNo,
          hospitalName: assigned.hospital.name,
          distanceKm: assigned.distanceKm,
          etaMinutes: assigned.ambulance.etaMinutes,
          message: `Ambulance ${assigned.ambulance.regNo} (${assigned.distanceKm.toFixed(
            2,
          )} km, ETA ${assigned.ambulance.etaMinutes} min) assigned with ${assigned.hospital.name}, which has a free bed reserved.`,
        };
      } catch (error) {
        lastError = error;
        if (error instanceof AssignmentError) {
          if (
            error.code === 'REQUEST_ALREADY_ASSIGNED' ||
            error.code === 'REQUEST_CLOSED' ||
            error.code === 'REQUEST_NOT_QUEUED'
          ) {
            return {
              status: 'NOT_QUEUED',
              requestId,
              message: `Emergency ${requestId} was already dispatched by someone else.`,
            };
          }
          // This ambulance was taken between the read and the lock: move on.
          if (error.code.startsWith('AMBULANCE_')) break;
          // Bed disappeared or does not fit: try the next hospital.
          continue;
        }
        throw error;
      }
    }
  }

  if (lastError instanceof AssignmentError) {
    return {
      status: 'WAITING_FOR_AMBULANCE',
      requestId,
      message: `${lastError.message} The call stays in the queue and is retried automatically.`,
    };
  }
  return waitingForAmbulance(requestId);
}

/**
 * Retry every queued call, highest priority first. Called whenever an
 * ambulance, bed or hospital slot is released, so a waiting patient is picked
 * up without a dispatcher clicking anything.
 */
export async function drainDispatchQueue(limit = 5): Promise<AutoDispatchResult[]> {
  if (!autoDispatchEnabled()) return [];

  const queued = await prisma.emergencyRequest.findMany({
    where: { status: RequestStatus.QUEUED, assignments: { none: { closedAt: null } } },
    select: { requestId: true, severity: true, status: true, createdAt: true },
  });

  const ordered = rankRequests(queued)
    .slice(0, limit)
    .map((entry) => entry.item.requestId);

  const results: AutoDispatchResult[] = [];
  for (const requestId of ordered) {
    results.push(await autoDispatchRequest(requestId));
  }
  return results;
}
