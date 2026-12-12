import {
  CaseEventType,
  CaseOutcome,
  RequestStatus,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../db/prisma';
import { areaLabel } from './dashboardService';

export interface CaseActor {
  userId: string;
  name: string;
}

export class CaseError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'CaseError';
  }
}

export interface CaseEventInput {
  requestId: string;
  actor: CaseActor;
  type: CaseEventType;
  status: string;
  message: string;
}

/** Append one event to the case timeline inside the caller's transaction. */
export async function recordCaseEvent(
  tx: Prisma.TransactionClient,
  input: CaseEventInput,
): Promise<void> {
  await tx.caseEvent.create({
    data: {
      requestId: input.requestId,
      actorUserId: input.actor.userId || null,
      actorName: input.actor.name,
      type: input.type,
      status: input.status,
      message: input.message,
    },
  });
}

function serializeEvent(event: {
  eventId: string;
  type: CaseEventType;
  status: string;
  message: string;
  actorName: string;
  createdAt: Date;
}) {
  return {
    eventId: event.eventId,
    type: event.type,
    status: event.status,
    message: event.message,
    actorName: event.actorName,
    createdAt: event.createdAt.toISOString(),
  };
}

export interface ReopenResult {
  status: 'reopened';
  requestId: string;
  requestStatus: 'QUEUED';
  reopenedCount: number;
  previousOutcome: CaseOutcome | null;
  message: string;
}

/**
 * Reopens a closed case. The ambulance and bed were released at closure, so the
 * case returns to the ranked queue and needs a fresh assignment. The previous
 * clinical outcome is cleared from the live record but stays in the timeline.
 */
export async function reopenCase(
  requestId: string,
  actor: CaseActor,
  reason: string | null,
): Promise<ReopenResult> {
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM emergency_request WHERE request_id = ${requestId} FOR UPDATE`;
    if (lock.length === 0) {
      throw new CaseError(
        'REQUEST_NOT_FOUND',
        404,
        `No emergency request exists with id ${requestId}.`,
      );
    }
    if (lock[0]!.status !== RequestStatus.CLOSED) {
      throw new CaseError(
        'REQUEST_NOT_CLOSED',
        409,
        `Emergency ${requestId} is ${lock[0]!.status}, not CLOSED. Only closed cases can be reopened.`,
      );
    }

    const request = await tx.emergencyRequest.findUniqueOrThrow({
      where: { requestId },
      include: {
        assignments: {
          where: { closedAt: { not: null } },
          orderBy: { assignedAt: 'desc' },
          take: 1,
        },
      },
    });
    const lastAssignment = request.assignments[0];
    if (!lastAssignment) {
      throw new CaseError(
        'CASE_HAS_NO_ASSIGNMENT',
        409,
        `Emergency ${requestId} has no closed assignment to reopen.`,
      );
    }

    const updated = await tx.emergencyRequest.update({
      where: { requestId },
      data: {
        status: RequestStatus.QUEUED,
        outcome: null,
        outcomeNotes: null,
        reopenedCount: { increment: 1 },
      },
    });

    const previousOutcome = request.outcome;
    const reasonText = reason ? ` Reason: ${reason}` : '';
    await recordCaseEvent(tx, {
      requestId,
      actor,
      type: CaseEventType.REOPENED,
      status: RequestStatus.QUEUED,
      message:
        `Case reopened by ${actor.name}.${reasonText}` +
        ` Previous assignment: ambulance ${lastAssignment.ambulanceId} to hospital ${lastAssignment.hospitalId}` +
        (previousOutcome ? `, outcome ${previousOutcome}.` : '.'),
    });

    return {
      status: 'reopened' as const,
      requestId,
      requestStatus: 'QUEUED' as const,
      reopenedCount: updated.reopenedCount,
      previousOutcome,
      message: `Case ${requestId} is back in the queue for a new assignment.`,
    };
  });
}

export async function listCaseHistory(requestId: string) {
  const request = await prisma.emergencyRequest.findUnique({
    where: { requestId },
    include: {
      patient: true,
      dispatcher: { select: { username: true } },
      assignments: {
        orderBy: { assignedAt: 'asc' },
        include: {
          ambulance: { select: { regNo: true } },
          hospital: { select: { name: true } },
        },
      },
      events: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!request) return null;

  return {
    request: {
      requestId: request.requestId,
      status: request.status,
      severity: request.severity,
      createdAt: request.createdAt.toISOString(),
      bloodGroupNeeded: request.bloodGroupNeeded,
      medicineNeeded: request.medicineNeeded,
      outcome: request.outcome,
      outcomeNotes: request.outcomeNotes,
      reopenedCount: request.reopenedCount,
      raisedBy: request.dispatcher.username,
      patient: {
        patientId: request.patient.patientId,
        name: request.patient.name,
        age: request.patient.age,
        contact: request.patient.contact,
      },
      location: {
        lat: request.lat,
        lon: request.lon,
        label: areaLabel(request.lat, request.lon),
      },
    },
    assignments: request.assignments.map((row) => ({
      assignmentId: row.assignmentId,
      ambulanceId: row.ambulanceId,
      ambulanceRegNo: row.ambulance.regNo,
      hospitalId: row.hospitalId,
      hospitalName: row.hospital.name,
      distanceKm: Number(row.distanceKm),
      readinessScore: row.readinessScore,
      partialFlag: row.partialFlag,
      reason: row.reason,
      assignedAt: row.assignedAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      closedReason: row.closedReason,
      reassignedFromId: row.reassignedFromId,
      outcome: row.outcome,
      outcomeNotes: row.outcomeNotes,
    })),
    events: request.events.map(serializeEvent),
  };
}

/** Newest case events across every request: the dispatcher activity audit. */
export async function listCaseActivity(limit: number) {
  const events = await prisma.caseEvent.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 100),
    include: {
      request: {
        select: {
          requestId: true,
          severity: true,
          status: true,
          patient: { select: { name: true } },
        },
      },
    },
  });

  return events.map((event) => ({
    ...serializeEvent(event),
    requestId: event.requestId,
    severity: event.request.severity,
    requestStatus: event.request.status,
    patientName: event.request.patient.name,
  }));
}
