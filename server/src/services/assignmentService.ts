import {
  AmbulanceStatus,
  BedType,
  CaseEventType,
  CaseOutcome,
  HospitalDecision,
  Prisma,
  RequestStatus,
} from '@prisma/client';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { etaMinutes, haversineKm } from '../utils/geo';
import { areaLabel } from '../utils/areas';
import { scoreHospital } from './readinessService';
import { recordCaseEvent } from './caseService';
import { assignmentAlertSummaries } from '../notifications/hospitalAlerts';
import {
  BedError,
  BED_TYPE_LABELS,
  releaseBedForCase,
  reserveBedForCase,
} from './bedService';
import type { CloseCaseInput } from '../validation/case';

function offerDeadline(from = new Date()): Date {
  return new Date(from.getTime() + env.offerTtlSeconds * 1000);
}

export interface AssignmentInput {
  requestId: string;
  ambulanceId: string;
  hospitalId: string;
}

export interface AssignmentActor {
  userId: string;
  name: string;
}

/** Domain failure with an HTTP status, thrown inside the transaction. */
export class AssignmentError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AssignmentError';
  }
}

export interface AssignmentResult {
  status: 'assigned';
  assignmentId: string;
  requestId: string;
  ambulanceId: string;
  hospitalId: string;
  distanceKm: number;
  readinessScore: number;
  partialFlag: boolean;
  reason: string;
  assignedAt: string;
  /** Deadline for the hospital to answer before the offer moves on. */
  offerExpiresAt: string;
  previousAssignmentId: string | null;
  bedType: string;
  bedTypeLabel: string;
  hospitalDecision: HospitalDecision;
  ambulance: {
    ambulanceId: string;
    regNo: string;
    distanceKm: number;
    etaMinutes: number;
  };
  hospital: {
    hospitalId: string;
    name: string;
    area: string;
    remainingFreeBeds: number;
  };
  request: {
    requestId: string;
    patientName: string;
    patientAge: number;
    severity: string;
  };
}

/**
 * Gate 1 / FR-06: one transaction reserves the ambulance, the hospital bed and
 * the request.
 *
 * The rows are locked in a fixed order (request, ambulance, hospital) with
 * SELECT ... FOR UPDATE, so two dispatchers racing for the same ambulance are
 * serialised: the first commits BUSY, the second re-reads BUSY and is rejected.
 * The partial unique indexes are the database-level backstop if anything
 * bypasses this service.
 */
export async function createAssignment(
  input: AssignmentInput,
  actor: AssignmentActor,
): Promise<AssignmentResult> {
  return prisma.$transaction(async (tx) => {
    const requestLock = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${input.requestId} FOR UPDATE`;
    if (requestLock.length === 0) {
      throw new AssignmentError(
        'REQUEST_NOT_FOUND',
        404,
        `No emergency request exists with id ${input.requestId}.`,
      );
    }

    const ambulanceLock = await tx.$queryRaw<{ status: string; active: boolean }[]>`
      SELECT status, active FROM ambulance WHERE ambulance_id = ${input.ambulanceId} FOR UPDATE`;
    if (ambulanceLock.length === 0) {
      throw new AssignmentError(
        'AMBULANCE_NOT_FOUND',
        404,
        `No ambulance exists with id ${input.ambulanceId}.`,
      );
    }

    const hospitalLock = await tx.$queryRaw<{ free_beds: number }[]>`
      SELECT free_beds FROM hospital WHERE hospital_id = ${input.hospitalId} FOR UPDATE`;
    if (hospitalLock.length === 0) {
      throw new AssignmentError(
        'HOSPITAL_NOT_FOUND',
        404,
        `No hospital exists with id ${input.hospitalId}.`,
      );
    }

    const request = await tx.emergencyRequest.findUnique({
      where: { requestId: input.requestId },
      include: {
        patient: true,
        assignments: { where: { closedAt: null }, select: { assignmentId: true } },
      },
    });
    if (!request) {
      throw new AssignmentError(
        'REQUEST_NOT_FOUND',
        404,
        `No emergency request exists with id ${input.requestId}.`,
      );
    }
    if (request.status === RequestStatus.CLOSED) {
      throw new AssignmentError(
        'REQUEST_CLOSED',
        409,
        `Emergency ${request.requestId} is closed and cannot be assigned.`,
      );
    }
    if (request.status === RequestStatus.ASSIGNED || request.assignments.length > 0) {
      throw new AssignmentError(
        'REQUEST_ALREADY_ASSIGNED',
        409,
        `Emergency ${request.requestId} already has an assignment.`,
      );
    }
    if (request.status !== RequestStatus.QUEUED) {
      throw new AssignmentError(
        'REQUEST_NOT_QUEUED',
        409,
        `Emergency ${request.requestId} is ${request.status}; only QUEUED calls can be assigned.`,
      );
    }
    if (!ambulanceLock[0]!.active) {
      throw new AssignmentError(
        'AMBULANCE_INACTIVE',
        409,
        `Ambulance ${input.ambulanceId} is deactivated and cannot be dispatched.`,
      );
    }
    if (ambulanceLock[0]!.status !== AmbulanceStatus.AVAILABLE) {
      throw new AssignmentError(
        'AMBULANCE_NOT_AVAILABLE',
        409,
        `Ambulance ${input.ambulanceId} is ${ambulanceLock[0]!.status}. Only AVAILABLE ambulances can be dispatched.`,
      );
    }
    if (hospitalLock[0]!.free_beds <= 0) {
      throw new AssignmentError(
        'HOSPITAL_NO_BEDS',
        409,
        `Hospital ${input.hospitalId} has no free beds, so the bed cannot be reserved.`,
      );
    }

    const ambulance = await tx.ambulance.findUniqueOrThrow({
      where: { ambulanceId: input.ambulanceId },
    });
    const hospital = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId: input.hospitalId },
      include: { bloodStock: true, medicineStock: true },
    });

    // Recompute readiness from the locked hospital stock; never trust the client.
    const readiness = scoreHospital(hospital, {
      requestId: request.requestId,
      lat: request.lat,
      lon: request.lon,
      bloodGroupNeeded: request.bloodGroupNeeded,
      medicineNeeded: request.medicineNeeded,
    });
    const ambulanceDistanceKm = haversineKm(
      { lat: request.lat, lon: request.lon },
      { lat: ambulance.lat, lon: ambulance.lon },
    );
    const eta = etaMinutes(ambulanceDistanceKm);
    const reason = `Ambulance ${ambulance.regNo} is ${ambulanceDistanceKm.toFixed(2)} km from the emergency (ETA ${eta} min); ${readiness.reason}.`;

    let reservation: { bedType: BedType; freeBeds: number };
    try {
      reservation = await reserveBedForCase(tx, {
        hospitalId: hospital.hospitalId,
        preferredType: request.bedTypeNeeded,
        requestId: request.requestId,
        actor: { userId: actor.userId, name: actor.name },
      });
    } catch (error) {
      if (error instanceof BedError) {
        throw new AssignmentError(error.code, error.status, error.message);
      }
      throw error;
    }

    const assignedAt = new Date();
    const assignment = await tx.assignment.create({
      data: {
        requestId: request.requestId,
        ambulanceId: ambulance.ambulanceId,
        hospitalId: hospital.hospitalId,
        distanceKm: new Prisma.Decimal(ambulanceDistanceKm),
        readinessScore: Math.round(readiness.score),
        partialFlag: readiness.partialFlag,
        reason,
        bedType: reservation.bedType,
        assignedAt,
        // The hospital has a bounded window to answer: an unanswered offer
        // must not hold a bed and a crew forever (see alertScheduler).
        offerExpiresAt: offerDeadline(assignedAt),
      },
    });

    await tx.ambulance.update({
      where: { ambulanceId: ambulance.ambulanceId },
      data: { status: AmbulanceStatus.BUSY },
    });
    await tx.emergencyRequest.update({
      where: { requestId: request.requestId },
      data: { status: RequestStatus.ASSIGNED },
    });
    await recordCaseEvent(tx, {
      requestId: request.requestId,
      actor,
      type: CaseEventType.ASSIGNED,
      status: RequestStatus.ASSIGNED,
      message: `Assigned ambulance ${ambulance.regNo} and one bed at ${hospital.name} (readiness ${Math.round(
        readiness.score,
      )}/100${readiness.partialFlag ? ', partial' : ''}).`,
    });

    return {
      status: 'assigned' as const,
      assignmentId: assignment.assignmentId,
      requestId: assignment.requestId,
      ambulanceId: assignment.ambulanceId,
      hospitalId: assignment.hospitalId,
      distanceKm: Number(assignment.distanceKm),
      readinessScore: assignment.readinessScore,
      partialFlag: assignment.partialFlag,
      reason: assignment.reason,
      assignedAt: assignment.assignedAt.toISOString(),
      offerExpiresAt: assignment.offerExpiresAt!.toISOString(),
      previousAssignmentId: null,
      bedType: reservation.bedType,
      bedTypeLabel: BED_TYPE_LABELS[reservation.bedType],
      hospitalDecision: assignment.hospitalDecision,
      ambulance: {
        ambulanceId: ambulance.ambulanceId,
        regNo: ambulance.regNo,
        distanceKm: ambulanceDistanceKm,
        etaMinutes: eta,
      },
      hospital: {
        hospitalId: hospital.hospitalId,
        name: hospital.name,
        area: areaLabel(hospital.lat, hospital.lon),
        remainingFreeBeds: reservation.freeBeds,
      },
      request: {
        requestId: request.requestId,
        patientName: request.patient.name,
        patientAge: request.patient.age,
        severity: request.severity,
      },
    };
  });
}

export interface ClosureResult {
  status: 'closed';
  assignmentId: string;
  requestId: string;
  closedAt: string;
  requestStatus: 'CLOSED';
  outcome: CaseOutcome | null;
  outcomeNotes: string | null;
  ambulance: { ambulanceId: string; regNo: string; status: string };
  hospital: {
    hospitalId: string;
    name: string;
    freeBeds: number;
    releasedBed: boolean;
  };
}

const OUTCOME_LABEL: Record<CaseOutcome, string> = {
  TREATED_DISCHARGED: 'treated and discharged',
  ADMITTED: 'admitted',
  TRANSFERRED: 'transferred',
  DECEASED: 'deceased',
  CANCELLED: 'cancelled',
};

/**
 * Gate 1 / FR-08: closing a case releases the ambulance and the reserved bed,
 * records the clinical outcome and appends one CLOSED event to the case history.
 *
 * Locks follow the same order as dispatch so a closure can never interleave
 * with a new dispatch into an impossible bed count.
 */
export async function closeAssignment(
  assignmentId: string,
  input: CloseCaseInput,
  actor: AssignmentActor,
): Promise<ClosureResult> {
  return prisma.$transaction(async (tx) => {
    const assignmentLock = await tx.$queryRaw<
      {
        request_id: string;
        hospital_id: string;
        ambulance_id: string;
        closed_at: Date | null;
        bed_type: BedType;
      }[]
    >`
      SELECT request_id, hospital_id, ambulance_id, closed_at, bed_type
      FROM assignment WHERE assignment_id = ${assignmentId} FOR UPDATE`;

    if (assignmentLock.length === 0) {
      throw new AssignmentError(
        'ASSIGNMENT_NOT_FOUND',
        404,
        `No assignment exists with id ${assignmentId}.`,
      );
    }
    const locked = assignmentLock[0]!;
    if (locked.closed_at) {
      throw new AssignmentError(
        'ASSIGNMENT_ALREADY_CLOSED',
        409,
        `Case ${locked.request_id} was already closed at ${locked.closed_at.toISOString()}.`,
      );
    }

    // Same lock order as createAssignment: request, ambulance, hospital.
    await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${locked.request_id} FOR UPDATE`;
    const ambulanceLock = await tx.$queryRaw<
      { status: string; reg_no: string }[]
    >`
      SELECT status, reg_no FROM ambulance WHERE ambulance_id = ${locked.ambulance_id} FOR UPDATE`;
    const hospitalLock = await tx.$queryRaw<
      { free_beds: number; total_beds: number; name: string }[]
    >`
      SELECT free_beds, total_beds, name FROM hospital WHERE hospital_id = ${locked.hospital_id} FOR UPDATE`;

    if (ambulanceLock.length === 0 || hospitalLock.length === 0) {
      throw new AssignmentError(
        'ASSIGNMENT_INCONSISTENT',
        409,
        'The assignment references an ambulance or hospital that no longer exists.',
      );
    }

    const closedAt = new Date();
    await tx.assignment.update({
      where: { assignmentId },
      data: {
        closedAt,
        closedReason: 'CLOSED',
        outcome: input.outcome ?? null,
        outcomeNotes: input.outcomeNotes ?? null,
      },
    });
    await tx.emergencyRequest.update({
      where: { requestId: locked.request_id },
      data: {
        status: RequestStatus.CLOSED,
        outcome: input.outcome ?? null,
        outcomeNotes: input.outcomeNotes ?? null,
      },
    });

    // A BUSY vehicle returns to the fleet; an OFFLINE vehicle stays offline.
    let ambulanceStatus = ambulanceLock[0]!.status;
    if (ambulanceStatus === AmbulanceStatus.BUSY) {
      ambulanceStatus = AmbulanceStatus.AVAILABLE;
      await tx.ambulance.update({
        where: { ambulanceId: locked.ambulance_id },
        data: { status: AmbulanceStatus.AVAILABLE },
      });
    }

    const hospital = hospitalLock[0]!;
    let releasedBeds: Awaited<ReturnType<typeof releaseBedForCase>>;
    try {
      releasedBeds = await releaseBedForCase(tx, {
        hospitalId: locked.hospital_id,
        bedType: locked.bed_type,
        requestId: locked.request_id,
        actor: { userId: actor.userId, name: actor.name },
      });
    } catch (error) {
      if (error instanceof BedError) {
        throw new AssignmentError(error.code, error.status, error.message);
      }
      throw error;
    }
    const updatedHospital = { freeBeds: releasedBeds.freeBeds };

    await recordCaseEvent(tx, {
      requestId: locked.request_id,
      actor,
      type: CaseEventType.CLOSED,
      status: RequestStatus.CLOSED,
      message:
        `Case closed` +
        (input.outcome ? ` as ${OUTCOME_LABEL[input.outcome]}` : '') +
        `. Ambulance ${ambulanceLock[0]!.reg_no} released and one bed at ${hospital.name} returned.` +
        (input.outcomeNotes ? ` Notes: ${input.outcomeNotes}` : ''),
    });

    return {
      status: 'closed' as const,
      assignmentId,
      requestId: locked.request_id,
      closedAt: closedAt.toISOString(),
      requestStatus: 'CLOSED' as const,
      outcome: input.outcome ?? null,
      outcomeNotes: input.outcomeNotes ?? null,
      ambulance: {
        ambulanceId: locked.ambulance_id,
        regNo: ambulanceLock[0]!.reg_no,
        status: ambulanceStatus,
      },
      hospital: {
        hospitalId: locked.hospital_id,
        name: hospital.name,
        freeBeds: updatedHospital.freeBeds,
        releasedBed: releasedBeds.released,
      },
    };
  });
}

export interface ReassignInput {
  ambulanceId?: string;
  hospitalId?: string;
}

/**
 * Replaces the ambulance and/or hospital on an open case.
 *
 * The old episode is closed as REASSIGNED, its ambulance and bed are released,
 * and a new episode reserves the new resources. Only one episode may be open,
 * enforced by the partial unique index. The case stays ASSIGNED throughout.
 */
export async function reassignAssignment(
  assignmentId: string,
  input: ReassignInput,
  actor: AssignmentActor,
): Promise<AssignmentResult & { hospitalChanged: boolean }> {
  return prisma.$transaction(async (tx) => {
    const assignmentLock = await tx.$queryRaw<
      {
        request_id: string;
        ambulance_id: string;
        hospital_id: string;
        closed_at: Date | null;
        bed_type: BedType;
      }[]
    >`
      SELECT request_id, ambulance_id, hospital_id, closed_at, bed_type
      FROM assignment WHERE assignment_id = ${assignmentId} FOR UPDATE`;
    if (assignmentLock.length === 0) {
      throw new AssignmentError(
        'ASSIGNMENT_NOT_FOUND',
        404,
        `No assignment exists with id ${assignmentId}.`,
      );
    }
    const current = assignmentLock[0]!;
    if (current.closed_at) {
      throw new AssignmentError(
        'ASSIGNMENT_ALREADY_CLOSED',
        409,
        `Case ${current.request_id} is already closed and cannot be reassigned. Reopen it first.`,
      );
    }

    const nextAmbulanceId = input.ambulanceId ?? current.ambulance_id;
    const nextHospitalId = input.hospitalId ?? current.hospital_id;
    const ambulanceChanged = nextAmbulanceId !== current.ambulance_id;
    const hospitalChanged = nextHospitalId !== current.hospital_id;
    if (!ambulanceChanged && !hospitalChanged) {
      throw new AssignmentError(
        'NOTHING_TO_REASSIGN',
        400,
        'Choose a different ambulance or hospital for the reassignment.',
      );
    }

    const requestLock = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${current.request_id} FOR UPDATE`;
    if (requestLock.length === 0) {
      throw new AssignmentError(
        'REQUEST_NOT_FOUND',
        404,
        `No emergency request exists with id ${current.request_id}.`,
      );
    }
    if (requestLock[0]!.status === RequestStatus.CLOSED) {
      throw new AssignmentError(
        'REQUEST_CLOSED',
        409,
        `Emergency ${current.request_id} is closed; reopen it before reassigning.`,
      );
    }

    // Lock ambulances in ID order, then hospitals, to keep a stable order.
    const ambulanceIds = [...new Set([current.ambulance_id, nextAmbulanceId])].sort();
    const ambulanceStatus = new Map<string, { status: string; active: boolean }>();
    for (const id of ambulanceIds) {
      const rows = await tx.$queryRaw<{ ambulance_id: string; status: string; active: boolean }[]>`
        SELECT ambulance_id, status, active FROM ambulance WHERE ambulance_id = ${id} FOR UPDATE`;
      if (rows.length === 0) {
        throw new AssignmentError(
          'AMBULANCE_NOT_FOUND',
          404,
          `No ambulance exists with id ${id}.`,
        );
      }
      ambulanceStatus.set(id, rows[0]!);
    }

    const hospitalIds = [...new Set([current.hospital_id, nextHospitalId])].sort();
    const hospitalBeds = new Map<string, { free_beds: number; total_beds: number }>();
    for (const id of hospitalIds) {
      const rows = await tx.$queryRaw<
        { free_beds: number; total_beds: number }[]
      >`SELECT free_beds, total_beds FROM hospital WHERE hospital_id = ${id} FOR UPDATE`;
      if (rows.length === 0) {
        throw new AssignmentError(
          'HOSPITAL_NOT_FOUND',
          404,
          `No hospital exists with id ${id}.`,
        );
      }
      hospitalBeds.set(id, rows[0]!);
    }

    const nextAmbulance = await tx.ambulance.findUniqueOrThrow({
      where: { ambulanceId: nextAmbulanceId },
    });
    if (ambulanceChanged) {
      const status = ambulanceStatus.get(nextAmbulanceId)!;
      if (!status.active) {
        throw new AssignmentError(
          'AMBULANCE_INACTIVE',
          409,
          `Ambulance ${nextAmbulance.regNo} is deactivated and cannot be dispatched.`,
        );
      }
      if (status.status !== AmbulanceStatus.AVAILABLE) {
        throw new AssignmentError(
          'AMBULANCE_NOT_AVAILABLE',
          409,
          `Ambulance ${nextAmbulance.regNo} is ${status.status}. Only AVAILABLE ambulances can be dispatched.`,
        );
      }
    }

    if (hospitalChanged && hospitalBeds.get(nextHospitalId)!.free_beds <= 0) {
      throw new AssignmentError(
        'HOSPITAL_NO_BEDS',
        409,
        `Hospital ${nextHospitalId} has no free beds, so the bed cannot be reserved.`,
      );
    }

    const request = await tx.emergencyRequest.findUniqueOrThrow({
      where: { requestId: current.request_id },
      include: { patient: true },
    });
    const hospital = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId: nextHospitalId },
      include: { bloodStock: true, medicineStock: true },
    });
    const oldAmbulance = await tx.ambulance.findUniqueOrThrow({
      where: { ambulanceId: current.ambulance_id },
    });
    const oldHospital = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId: current.hospital_id },
    });

    const readiness = scoreHospital(hospital, {
      requestId: request.requestId,
      lat: request.lat,
      lon: request.lon,
      bloodGroupNeeded: request.bloodGroupNeeded,
      medicineNeeded: request.medicineNeeded,
    });
    const distanceKm = haversineKm(
      { lat: request.lat, lon: request.lon },
      { lat: nextAmbulance.lat, lon: nextAmbulance.lon },
    );
    const eta = etaMinutes(distanceKm);
    const reason =
      `Reassigned from ambulance ${oldAmbulance.regNo} / ${oldHospital.name}. ` +
      `Ambulance ${nextAmbulance.regNo} is ${distanceKm.toFixed(2)} km from the emergency (ETA ${eta} min); ${readiness.reason}.`;

    const reassignedAt = new Date();
    await tx.assignment.update({
      where: { assignmentId },
      data: { closedAt: reassignedAt, closedReason: 'REASSIGNED' },
    });

    // Release the old resources, then reserve the new ones. When the hospital
    // is unchanged its bed simply stays reserved.
    if (ambulanceChanged) {
      if (oldAmbulance.status === AmbulanceStatus.BUSY) {
        await tx.ambulance.update({
          where: { ambulanceId: oldAmbulance.ambulanceId },
          data: { status: AmbulanceStatus.AVAILABLE },
        });
      }
      await tx.ambulance.update({
        where: { ambulanceId: nextAmbulance.ambulanceId },
        data: { status: AmbulanceStatus.BUSY },
      });
    }
    let reservation: { bedType: BedType; freeBeds: number } | null = null;
    if (hospitalChanged) {
      try {
        await releaseBedForCase(tx, {
          hospitalId: oldHospital.hospitalId,
          bedType: current.bed_type,
          requestId: request.requestId,
          actor: { userId: actor.userId, name: actor.name },
          note: `Reassignment released ${BED_TYPE_LABELS[current.bed_type]} bed at ${oldHospital.name}`,
        });
        reservation = await reserveBedForCase(tx, {
          hospitalId: hospital.hospitalId,
          preferredType: request.bedTypeNeeded,
          requestId: request.requestId,
          actor: { userId: actor.userId, name: actor.name },
        });
      } catch (error) {
        if (error instanceof BedError) {
          throw new AssignmentError(error.code, error.status, error.message);
        }
        throw error;
      }
    }

    const episodeAt = new Date();
    const assignment = await tx.assignment.create({
      data: {
        requestId: request.requestId,
        ambulanceId: nextAmbulance.ambulanceId,
        hospitalId: hospital.hospitalId,
        distanceKm: new Prisma.Decimal(distanceKm),
        readinessScore: Math.round(readiness.score),
        partialFlag: readiness.partialFlag,
        reason,
        reassignedFromId: assignmentId,
        bedType: reservation?.bedType ?? current.bed_type,
        // A re-routed patient gives the new hospital its own answer window.
        assignedAt: episodeAt,
        offerExpiresAt: offerDeadline(episodeAt),
      },
    });

    await recordCaseEvent(tx, {
      requestId: request.requestId,
      actor,
      type: CaseEventType.REASSIGNED,
      status: RequestStatus.ASSIGNED,
      message:
        `Reassigned from ambulance ${oldAmbulance.regNo} / ${oldHospital.name} ` +
        `to ambulance ${nextAmbulance.regNo} / ${hospital.name}. New ETA ${eta} min.`,
    });

    const remaining =
      reservation?.freeBeds ??
      hospitalBeds.get(hospital.hospitalId)?.free_beds ??
      hospital.freeBeds;

    return {
      status: 'assigned' as const,
      assignmentId: assignment.assignmentId,
      requestId: assignment.requestId,
      ambulanceId: assignment.ambulanceId,
      hospitalId: assignment.hospitalId,
      distanceKm: Number(assignment.distanceKm),
      readinessScore: assignment.readinessScore,
      partialFlag: assignment.partialFlag,
      reason: assignment.reason,
      assignedAt: assignment.assignedAt.toISOString(),
      offerExpiresAt: assignment.offerExpiresAt!.toISOString(),
      previousAssignmentId: assignmentId,
      // A different receiving hospital must be alerted; a same-hospital crew
      // swap must not fire a second incoming-patient alert.
      hospitalChanged,
      bedType: reservation?.bedType ?? current.bed_type,
      bedTypeLabel: BED_TYPE_LABELS[reservation?.bedType ?? current.bed_type],
      hospitalDecision: assignment.hospitalDecision,
      ambulance: {
        ambulanceId: nextAmbulance.ambulanceId,
        regNo: nextAmbulance.regNo,
        distanceKm,
        etaMinutes: eta,
      },
      hospital: {
        hospitalId: hospital.hospitalId,
        name: hospital.name,
        area: areaLabel(hospital.lat, hospital.lon),
        remainingFreeBeds: remaining,
      },
      request: {
        requestId: request.requestId,
        patientName: request.patient.name,
        patientAge: request.patient.age,
        severity: request.severity,
      },
    };
  });
}

export interface HospitalDecisionResult {
  status: 'accepted' | 'declined' | 'already_accepted';
  assignmentId: string;
  requestId: string;
  hospitalId: string;
  decision: HospitalDecision;
  requestStatus: RequestStatus;
  releasedAmbulance: boolean;
  releasedBed: boolean;
  message: string;
}

/**
 * The receiving hospital accepts or declines a dispatch offer. Declining is
 * allowed only before the patient is on board: it releases the reserved
 * ambulance and bed and puts the call back into the dispatcher queue, where it
 * can be offered to another hospital. The decision is written once.
 */
export async function decideHospitalOffer(
  assignmentId: string,
  hospitalId: string,
  action: 'ACCEPT' | 'DECLINE',
  note: string | null,
  actor: AssignmentActor,
): Promise<HospitalDecisionResult> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      {
        request_id: string;
        hospital_id: string;
        ambulance_id: string;
        bed_type: BedType;
        pickup_at: Date | null;
        closed_at: Date | null;
        hospital_decision: HospitalDecision;
      }[]
    >`
      SELECT request_id, hospital_id, ambulance_id, bed_type, pickup_at, closed_at,
             hospital_decision
      FROM assignment WHERE assignment_id = ${assignmentId} FOR UPDATE`;
    if (rows.length === 0) {
      throw new AssignmentError(
        'ASSIGNMENT_NOT_FOUND',
        404,
        `No assignment exists with id ${assignmentId}.`,
      );
    }
    const row = rows[0]!;
    if (row.hospital_id !== hospitalId) {
      throw new AssignmentError(
        'FORBIDDEN',
        403,
        'This offer belongs to another hospital.',
      );
    }
    if (row.closed_at) {
      throw new AssignmentError(
        'ASSIGNMENT_ALREADY_CLOSED',
        409,
        `Case ${row.request_id} is already closed.`,
      );
    }
    if (action === 'DECLINE' && row.pickup_at) {
      throw new AssignmentError(
        'PATIENT_ALREADY_PICKED_UP',
        409,
        'The patient is already on board; this offer can no longer be declined.',
      );
    }
    if (row.hospital_decision === HospitalDecision.DECLINED) {
      throw new AssignmentError(
        'OFFER_ALREADY_DECLINED',
        409,
        `Case ${row.request_id} was already declined by this hospital.`,
      );
    }
    if (action === 'ACCEPT' && row.hospital_decision === HospitalDecision.ACCEPTED) {
      return {
        status: 'already_accepted' as const,
        assignmentId,
        requestId: row.request_id,
        hospitalId,
        decision: HospitalDecision.ACCEPTED,
        requestStatus: RequestStatus.ASSIGNED,
        releasedAmbulance: false,
        releasedBed: false,
        message: `Hospital acceptance for ${row.request_id} was already recorded.`,
      };
    }

    // Same lock order as dispatch and closure: request, ambulance, hospital.
    await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${row.request_id} FOR UPDATE`;
    const ambulanceRows = await tx.$queryRaw<{ status: string; reg_no: string }[]>`
      SELECT status, reg_no FROM ambulance WHERE ambulance_id = ${row.ambulance_id} FOR UPDATE`;

    const decidedAt = new Date();

    if (action === 'ACCEPT') {
      await tx.assignment.update({
        where: { assignmentId },
        data: {
          hospitalDecision: HospitalDecision.ACCEPTED,
          hospitalDecidedAt: decidedAt,
          hospitalDecisionNote: note,
        },
      });
      await recordCaseEvent(tx, {
        requestId: row.request_id,
        actor,
        type: CaseEventType.HOSPITAL_ACCEPTED,
        status: RequestStatus.ASSIGNED,
        message: `Hospital accepted the patient and reserved bed.${note ? ` Note: ${note}` : ''}`,
      });
      return {
        status: 'accepted' as const,
        assignmentId,
        requestId: row.request_id,
        hospitalId,
        decision: HospitalDecision.ACCEPTED,
        requestStatus: RequestStatus.ASSIGNED,
        releasedAmbulance: false,
        releasedBed: false,
        message: `Offer accepted. ${row.request_id} is confirmed for your hospital.`,
      };
    }

    let releasedBed = false;
    try {
      const released = await releaseBedForCase(tx, {
        hospitalId: row.hospital_id,
        bedType: row.bed_type,
        requestId: row.request_id,
        actor: { userId: actor.userId, name: actor.name },
        note: `Offer declined by hospital; released ${BED_TYPE_LABELS[row.bed_type]} bed for ${row.request_id}`,
      });
      releasedBed = released.released;
    } catch (error) {
      if (error instanceof BedError) {
        throw new AssignmentError(error.code, error.status, error.message);
      }
      throw error;
    }

    let releasedAmbulance = false;
    if (ambulanceRows[0]?.status === AmbulanceStatus.BUSY) {
      await tx.ambulance.update({
        where: { ambulanceId: row.ambulance_id },
        data: { status: AmbulanceStatus.AVAILABLE },
      });
      releasedAmbulance = true;
    }

    await tx.assignment.update({
      where: { assignmentId },
      data: {
        hospitalDecision: HospitalDecision.DECLINED,
        hospitalDecidedAt: decidedAt,
        hospitalDecisionNote: note,
        closedAt: decidedAt,
        closedReason: 'DECLINED',
      },
    });
    await tx.emergencyRequest.update({
      where: { requestId: row.request_id },
      data: { status: RequestStatus.QUEUED },
    });
    // Remember the refusal for the whole call, not just this retry: a later
    // queue drain must never offer the same patient to this hospital again.
    await tx.requestHospitalDecline.upsert({
      where: {
        requestId_hospitalId: {
          requestId: row.request_id,
          hospitalId: row.hospital_id,
        },
      },
      create: {
        requestId: row.request_id,
        hospitalId: row.hospital_id,
        reason: 'DECLINED',
        note,
      },
      update: { reason: 'DECLINED', note, createdAt: new Date() },
    });
    await recordCaseEvent(tx, {
      requestId: row.request_id,
      actor,
      type: CaseEventType.HOSPITAL_DECLINED,
      status: RequestStatus.QUEUED,
      message:
        `Hospital declined the offer; ambulance ${ambulanceRows[0]?.reg_no ?? ''} and the bed were released and the call returned to the dispatcher queue.` +
        (note ? ` Reason: ${note}` : ''),
    });

    return {
      status: 'declined' as const,
      assignmentId,
      requestId: row.request_id,
      hospitalId,
      decision: HospitalDecision.DECLINED,
      requestStatus: RequestStatus.QUEUED,
      releasedAmbulance,
      releasedBed,
      message: `Offer declined. ${row.request_id} is back in the dispatcher queue.`,
    };
  });
}

export interface OfferExpiryResult {
  status: 'expired';
  assignmentId: string;
  requestId: string;
  hospitalId: string;
  releasedAmbulance: boolean;
  releasedBed: boolean;
}

/**
 * Releases an offer the hospital never answered.
 *
 * The deadline exists so a missed alert cannot silently hold a bed and a crew
 * for the rest of the shift: the call goes back to the queue with the hospital
 * remembered as a non-answerer, and the dispatcher's automatic re-dispatch
 * offers it to the next hospital immediately.
 */
export async function expireHospitalOffer(
  assignmentId: string,
  actor: AssignmentActor,
): Promise<OfferExpiryResult | null> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      {
        request_id: string;
        hospital_id: string;
        ambulance_id: string;
        bed_type: BedType;
        pickup_at: Date | null;
        closed_at: Date | null;
        hospital_decision: HospitalDecision;
        offer_expires_at: Date | null;
      }[]
    >`
      SELECT request_id, hospital_id, ambulance_id, bed_type, pickup_at, closed_at,
             hospital_decision, offer_expires_at
      FROM assignment WHERE assignment_id = ${assignmentId} FOR UPDATE`;
    if (rows.length === 0) return null;
    const row = rows[0]!;

    // Answered, closed or picked up in the meantime: nothing to expire.
    if (
      row.closed_at ||
      row.pickup_at ||
      row.hospital_decision !== HospitalDecision.PENDING ||
      !row.offer_expires_at ||
      row.offer_expires_at.getTime() > Date.now()
    ) {
      return null;
    }

    await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${row.request_id} FOR UPDATE`;
    const ambulanceRows = await tx.$queryRaw<{ status: string; reg_no: string }[]>`
      SELECT status, reg_no FROM ambulance WHERE ambulance_id = ${row.ambulance_id} FOR UPDATE`;

    let releasedBed = false;
    try {
      const released = await releaseBedForCase(tx, {
        hospitalId: row.hospital_id,
        bedType: row.bed_type,
        requestId: row.request_id,
        actor: { userId: actor.userId, name: actor.name },
        note: `Offer timed out; released ${BED_TYPE_LABELS[row.bed_type]} bed for ${row.request_id}`,
      });
      releasedBed = released.released;
    } catch (error) {
      if (error instanceof BedError) {
        throw new AssignmentError(error.code, error.status, error.message);
      }
      throw error;
    }

    let releasedAmbulance = false;
    if (ambulanceRows[0]?.status === AmbulanceStatus.BUSY) {
      await tx.ambulance.update({
        where: { ambulanceId: row.ambulance_id },
        data: { status: AmbulanceStatus.AVAILABLE },
      });
      releasedAmbulance = true;
    }

    const expiredAt = new Date();
    await tx.assignment.update({
      where: { assignmentId },
      data: {
        hospitalDecision: HospitalDecision.DECLINED,
        hospitalDecidedAt: expiredAt,
        hospitalDecisionNote: 'Offer timed out without a response.',
        closedAt: expiredAt,
        closedReason: 'EXPIRED',
      },
    });
    await tx.emergencyRequest.update({
      where: { requestId: row.request_id },
      data: { status: RequestStatus.QUEUED },
    });
    await tx.requestHospitalDecline.upsert({
      where: {
        requestId_hospitalId: {
          requestId: row.request_id,
          hospitalId: row.hospital_id,
        },
      },
      create: {
        requestId: row.request_id,
        hospitalId: row.hospital_id,
        reason: 'EXPIRED',
        note: 'Offer timed out without a response.',
      },
      update: {
        reason: 'EXPIRED',
        note: 'Offer timed out without a response.',
        createdAt: expiredAt,
      },
    });
    await recordCaseEvent(tx, {
      requestId: row.request_id,
      actor,
      type: CaseEventType.HOSPITAL_DECLINED,
      status: RequestStatus.QUEUED,
      message:
        `No answer before the offer deadline; ambulance ${ambulanceRows[0]?.reg_no ?? ''} and the bed were released and the call went back to the queue for the next hospital.`,
    });

    return {
      status: 'expired' as const,
      assignmentId,
      requestId: row.request_id,
      hospitalId: row.hospital_id,
      releasedAmbulance,
      releasedBed,
    };
  });
}

export interface PickupResult {
  status: 'picked_up' | 'already_picked_up';
  assignmentId: string;
  requestId: string;
  pickupAt: string;
  message: string;
}

/**
 * Marks the patient as on board. This is the single legal transition from the
 * TO_PATIENT leg to the TO_HOSPITAL leg for live tracking; the timestamp is
 * written once and a case event records who reported it.
 */
export async function markPatientPickedUp(
  assignmentId: string,
  actor: AssignmentActor,
): Promise<PickupResult> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { request_id: string; closed_at: Date | null; pickup_at: Date | null }[]
    >`
      SELECT request_id, closed_at, pickup_at FROM assignment
      WHERE assignment_id = ${assignmentId} FOR UPDATE`;
    if (rows.length === 0) {
      throw new AssignmentError(
        'ASSIGNMENT_NOT_FOUND',
        404,
        `No assignment exists with id ${assignmentId}.`,
      );
    }
    const row = rows[0]!;
    if (row.closed_at) {
      throw new AssignmentError(
        'ASSIGNMENT_ALREADY_CLOSED',
        409,
        `Case ${row.request_id} is already closed.`,
      );
    }
    const decision = await tx.assignment.findUniqueOrThrow({
      where: { assignmentId },
      select: { hospitalDecision: true, hospital: { select: { name: true } } },
    });
    if (decision.hospitalDecision === HospitalDecision.DECLINED) {
      throw new AssignmentError(
        'OFFER_DECLINED',
        409,
        'The hospital declined this offer; reassign the case before recording pickup.',
      );
    }
    if (decision.hospitalDecision === HospitalDecision.PENDING) {
      throw new AssignmentError(
        'HOSPITAL_NOT_ACCEPTED',
        409,
        `${decision.hospital.name} has not accepted this patient yet. Accept the offer before recording pickup.`,
      );
    }
    if (row.pickup_at) {
      return {
        status: 'already_picked_up' as const,
        assignmentId,
        requestId: row.request_id,
        pickupAt: row.pickup_at.toISOString(),
        message: `Patient pickup for ${row.request_id} was already recorded.`,
      };
    }

    const pickupAt = new Date();
    await tx.assignment.update({
      where: { assignmentId },
      data: { pickupAt },
    });
    await recordCaseEvent(tx, {
      requestId: row.request_id,
      actor,
      type: CaseEventType.PICKED_UP,
      status: RequestStatus.ASSIGNED,
      message: `Patient on board; ambulance is now heading to the hospital. Reported by ${actor.name}.`,
    });

    return {
      status: 'picked_up' as const,
      assignmentId,
      requestId: row.request_id,
      pickupAt: pickupAt.toISOString(),
      message: `Patient pickup recorded for ${row.request_id}. Live tracking now shows the hospital leg.`,
    };
  });
}

/** Assignment desk history: open cases first, then the most recent closures. */
export async function listAssignments(limit = 20) {
  const rows = await prisma.assignment.findMany({
    orderBy: [
      { closedAt: { sort: 'asc', nulls: 'first' } },
      { assignedAt: 'desc' },
    ],
    take: limit,
    include: {
      ambulance: true,
      hospital: true,
      request: { include: { patient: true } },
    },
  });

  const alerts = await assignmentAlertSummaries(rows.map((row) => row.assignmentId));

  return rows.map((row) => ({
    assignmentId: row.assignmentId,
    requestId: row.requestId,
    offerExpiresAt: row.offerExpiresAt?.toISOString() ?? null,
    offerSecondsRemaining:
      row.offerExpiresAt && !row.closedAt
        ? Math.max(0, Math.round((row.offerExpiresAt.getTime() - Date.now()) / 1000))
        : null,
    alert: alerts.get(row.assignmentId) ?? null,
    patientName: row.request.patient.name,
    severity: row.request.severity,
    ambulanceRegNo: row.ambulance.regNo,
    hospitalName: row.hospital.name,
    distanceKm: Number(row.distanceKm),
    readinessScore: row.readinessScore,
    partialFlag: row.partialFlag,
    reason: row.reason,
    assignedAt: row.assignedAt.toISOString(),
    pickupAt: row.pickupAt?.toISOString() ?? null,
    hospitalDecision: row.hospitalDecision,
    hospitalDecidedAt: row.hospitalDecidedAt?.toISOString() ?? null,
    hospitalDecisionNote: row.hospitalDecisionNote,
    closedAt: row.closedAt?.toISOString() ?? null,
    closedReason: row.closedReason,
    outcome: row.outcome,
    bedType: row.bedType,
  }));
}
