import { BedMovementReason, BedType, Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import type { AdjustBedInput, AddBedInput } from '../validation/beds';

type Tx = Prisma.TransactionClient;

export const BED_TYPE_LABELS: Record<BedType, string> = {
  GENERAL: 'General ward',
  ICU: 'ICU',
  EMERGENCY: 'Emergency',
  PEDIATRIC: 'Paediatric',
  MATERNITY: 'Maternity',
  ISOLATION: 'Isolation',
};

export class BedError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'BedError';
  }
}

export interface BedActor {
  userId: string | null;
  name: string;
}

export interface BedInventory {
  hospitalId: string;
  totalBeds: number;
  freeBeds: number;
  occupiedBeds: number;
  beds: {
    bedType: BedType;
    label: string;
    totalBeds: number;
    freeBeds: number;
    occupiedBeds: number;
    occupancyPercent: number;
  }[];
  movements: {
    movementId: string;
    bedType: BedType;
    label: string;
    previousTotal: number;
    newTotal: number;
    previousFree: number;
    newFree: number;
    deltaTotal: number;
    deltaFree: number;
    reason: BedMovementReason;
    requestId: string | null;
    note: string | null;
    actorName: string;
    createdAt: string;
  }[];
}

async function lockHospital(tx: Tx, hospitalId: string) {
  const rows = await tx.$queryRaw<{ total_beds: number; free_beds: number }[]>`
    SELECT total_beds, free_beds FROM hospital
    WHERE hospital_id = ${hospitalId} FOR UPDATE`;
  if (rows.length === 0) {
    throw new BedError(
      'HOSPITAL_NOT_FOUND',
      404,
      `No hospital exists with id ${hospitalId}.`,
    );
  }
  return rows[0]!;
}

/**
 * The aggregate hospital columns are the sum of the typed rows. Older hospitals
 * (and the seeded demo) get a GENERAL row that matches their current capacity
 * the first time any bed write happens.
 */
async function ensureGeneralRow(
  tx: Tx,
  hospitalId: string,
  aggregate: { total_beds: number; free_beds: number },
) {
  return tx.hospitalBed.upsert({
    where: { hospitalId_bedType: { hospitalId, bedType: BedType.GENERAL } },
    create: {
      hospitalId,
      bedType: BedType.GENERAL,
      totalBeds: aggregate.total_beds,
      freeBeds: aggregate.free_beds,
    },
    update: {},
  });
}

async function recordMovement(
  tx: Tx,
  input: {
    hospitalId: string;
    bedType: BedType;
    previousTotal: number;
    newTotal: number;
    previousFree: number;
    newFree: number;
    reason: BedMovementReason;
    requestId?: string | null;
    note?: string | null;
    actor: BedActor;
  },
) {
  if (
    input.previousTotal === input.newTotal &&
    input.previousFree === input.newFree
  ) {
    return;
  }
  await tx.bedMovement.create({
    data: {
      hospitalId: input.hospitalId,
      bedType: input.bedType,
      previousTotal: input.previousTotal,
      newTotal: input.newTotal,
      previousFree: input.previousFree,
      newFree: input.newFree,
      deltaTotal: input.newTotal - input.previousTotal,
      deltaFree: input.newFree - input.previousFree,
      reason: input.reason,
      requestId: input.requestId ?? null,
      note: input.note ?? null,
      actorUserId: input.actor.userId,
      actorName: input.actor.name,
    },
  });
}

async function serializeInventory(
  tx: Tx,
  hospitalId: string,
  movementLimit = 30,
): Promise<BedInventory> {
  const hospital = await tx.hospital.findUniqueOrThrow({
    where: { hospitalId },
    select: { totalBeds: true, freeBeds: true },
  });
  const rows = await tx.hospitalBed.findMany({
    where: { hospitalId },
    orderBy: { bedType: 'asc' },
  });
  const movements = await tx.bedMovement.findMany({
    where: { hospitalId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(movementLimit, 1), 100),
  });

  return {
    hospitalId,
    totalBeds: hospital.totalBeds,
    freeBeds: hospital.freeBeds,
    occupiedBeds: hospital.totalBeds - hospital.freeBeds,
    beds: rows.map((row) => ({
      bedType: row.bedType,
      label: BED_TYPE_LABELS[row.bedType],
      totalBeds: row.totalBeds,
      freeBeds: row.freeBeds,
      occupiedBeds: row.totalBeds - row.freeBeds,
      occupancyPercent:
        row.totalBeds === 0 ? 0 : Math.round(((row.totalBeds - row.freeBeds) / row.totalBeds) * 100),
    })),
    movements: movements.map((row) => ({
      movementId: row.movementId,
      bedType: row.bedType,
      label: BED_TYPE_LABELS[row.bedType],
      previousTotal: row.previousTotal,
      newTotal: row.newTotal,
      previousFree: row.previousFree,
      newFree: row.newFree,
      deltaTotal: row.deltaTotal,
      deltaFree: row.deltaFree,
      reason: row.reason,
      requestId: row.requestId,
      note: row.note,
      actorName: row.actorName,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function getBedInventory(
  hospitalId: string,
  movementLimit = 30,
): Promise<BedInventory> {
  const exists = await prisma.hospital.findUnique({
    where: { hospitalId },
    select: { hospitalId: true },
  });
  if (!exists) {
    throw new BedError(
      'HOSPITAL_NOT_FOUND',
      404,
      `No hospital exists with id ${hospitalId}.`,
    );
  }
  return prisma.$transaction((tx) => serializeInventory(tx, hospitalId, movementLimit));
}

/** POST /api/hospital/beds - define or extend one bed category. */
export async function addBeds(
  hospitalId: string,
  input: AddBedInput,
  actor: BedActor,
): Promise<BedInventory> {
  return prisma.$transaction(async (tx) => {
    const hospital = await lockHospital(tx, hospitalId);
    const existing = await tx.hospitalBed.findUnique({
      where: { hospitalId_bedType: { hospitalId, bedType: input.bedType } },
    });
    const previousTotal = existing?.totalBeds ?? 0;
    const previousFree = existing?.freeBeds ?? 0;
    const nextTotal = previousTotal + input.count;
    const nextFree = previousFree + input.count;

    await tx.hospitalBed.upsert({
      where: { hospitalId_bedType: { hospitalId, bedType: input.bedType } },
      create: {
        hospitalId,
        bedType: input.bedType,
        totalBeds: nextTotal,
        freeBeds: nextFree,
      },
      update: { totalBeds: nextTotal, freeBeds: nextFree },
    });
    await tx.hospital.update({
      where: { hospitalId },
      data: {
        totalBeds: hospital.total_beds + input.count,
        freeBeds: hospital.free_beds + input.count,
      },
    });

    await recordMovement(tx, {
      hospitalId,
      bedType: input.bedType,
      previousTotal,
      newTotal: nextTotal,
      previousFree,
      newFree: nextFree,
      reason: BedMovementReason.ADDED,
      note: input.note ?? `Added ${input.count} ${BED_TYPE_LABELS[input.bedType]} bed(s)`,
      actor,
    });
    await tx.auditLog.create({
      data: {
        hospitalId,
        actorUserId: actor.userId ?? 'SYSTEM',
        actorName: actor.name,
        action: 'BED_ADD',
        entity: 'hospital_bed',
        detail: `Added ${input.count} ${BED_TYPE_LABELS[input.bedType]} bed(s): ${previousTotal} -> ${nextTotal} total.`,
      },
    });

    return serializeInventory(tx, hospitalId);
  });
}

/** PATCH /api/hospital/beds/:bedType - correct capacity or free beds. */
export async function adjustBeds(
  hospitalId: string,
  bedType: BedType,
  input: AdjustBedInput,
  actor: BedActor,
): Promise<BedInventory> {
  return prisma.$transaction(async (tx) => {
    const hospital = await lockHospital(tx, hospitalId);
    const existing = await tx.hospitalBed.findUnique({
      where: { hospitalId_bedType: { hospitalId, bedType } },
    });
    if (!existing) {
      throw new BedError(
        'BED_TYPE_NOT_TRACKED',
        400,
        `No ${BED_TYPE_LABELS[bedType]} beds are tracked yet. Add that bed type first.`,
      );
    }

    const nextTotal = input.totalBeds ?? existing.totalBeds;
    const nextFree = input.freeBeds ?? existing.freeBeds;
    if (nextFree > nextTotal) {
      throw new BedError(
        'FREE_BEDS_EXCEEDS_TOTAL',
        400,
        `Free ${BED_TYPE_LABELS[bedType]} beds cannot exceed the ${nextTotal} total beds.`,
      );
    }

    const totalDelta = nextTotal - existing.totalBeds;
    const freeDelta = nextFree - existing.freeBeds;
    if (
      hospital.total_beds + totalDelta < 0 ||
      hospital.free_beds + freeDelta < 0
    ) {
      throw new BedError(
        'BED_BREAKDOWN_CONFLICT',
        409,
        'That change would make the hospital totals negative. Adjust the other bed types first.',
      );
    }

    await tx.hospitalBed.update({
      where: { hospitalId_bedType: { hospitalId, bedType } },
      data: { totalBeds: nextTotal, freeBeds: nextFree },
    });
    await tx.hospital.update({
      where: { hospitalId },
      data: {
        totalBeds: hospital.total_beds + totalDelta,
        freeBeds: hospital.free_beds + freeDelta,
      },
    });

    await recordMovement(tx, {
      hospitalId,
      bedType,
      previousTotal: existing.totalBeds,
      newTotal: nextTotal,
      previousFree: existing.freeBeds,
      newFree: nextFree,
      reason: BedMovementReason.ADJUSTED,
      note: input.note ?? null,
      actor,
    });
    await tx.auditLog.create({
      data: {
        hospitalId,
        actorUserId: actor.userId ?? 'SYSTEM',
        actorName: actor.name,
        action: 'BED_ADJUST',
        entity: 'hospital_bed',
        detail:
          `${BED_TYPE_LABELS[bedType]} beds: total ${existing.totalBeds} -> ${nextTotal}, ` +
          `free ${existing.freeBeds} -> ${nextFree}.` +
          (input.note ? ` Note: ${input.note}` : ''),
      },
    });

    return serializeInventory(tx, hospitalId);
  });
}

/**
 * Keeps the aggregate hospital columns and the GENERAL row consistent when the
 * legacy resources form (or the dataset import) edits total/free beds directly.
 */
export async function applyAggregateBedEdit(
  tx: Tx,
  hospitalId: string,
  current: { totalBeds: number; freeBeds: number },
  next: { totalBeds: number; freeBeds: number },
  actor: BedActor,
  note?: string,
) {
  const general = await ensureGeneralRow(tx, hospitalId, {
    total_beds: current.totalBeds,
    free_beds: current.freeBeds,
  });
  const totalDelta = next.totalBeds - current.totalBeds;
  const freeDelta = next.freeBeds - current.freeBeds;
  if (totalDelta === 0 && freeDelta === 0) return;

  const nextGeneralTotal = general.totalBeds + totalDelta;
  const nextGeneralFree = general.freeBeds + freeDelta;
  if (
    nextGeneralTotal < 0 ||
    nextGeneralFree < 0 ||
    nextGeneralFree > nextGeneralTotal
  ) {
    throw new BedError(
      'BED_BREAKDOWN_CONFLICT',
      409,
      'Those aggregate values cannot be applied to the GENERAL bed type. Adjust the typed beds instead.',
    );
  }

  await tx.hospitalBed.update({
    where: { hospitalId_bedType: { hospitalId, bedType: BedType.GENERAL } },
    data: { totalBeds: nextGeneralTotal, freeBeds: nextGeneralFree },
  });
  await tx.hospital.update({
    where: { hospitalId },
    data: { totalBeds: next.totalBeds, freeBeds: next.freeBeds },
  });
  await recordMovement(tx, {
    hospitalId,
    bedType: BedType.GENERAL,
    previousTotal: general.totalBeds,
    newTotal: nextGeneralTotal,
    previousFree: general.freeBeds,
    newFree: nextGeneralFree,
    reason: BedMovementReason.ADJUSTED,
    note: note ?? 'Aggregate bed edit',
    actor,
  });
}

/** Replaces the whole typed breakdown when a dataset import sets new totals. */
export async function replaceBedInventory(
  tx: Tx,
  hospitalId: string,
  previous: { totalBeds: number; freeBeds: number },
  next: { totalBeds: number; freeBeds: number },
  actor: BedActor,
) {
  await tx.hospital.update({
    where: { hospitalId },
    data: { totalBeds: next.totalBeds, freeBeds: next.freeBeds },
  });
  await tx.hospitalBed.deleteMany({ where: { hospitalId } });
  await tx.hospitalBed.create({
    data: {
      hospitalId,
      bedType: BedType.GENERAL,
      totalBeds: next.totalBeds,
      freeBeds: next.freeBeds,
    },
  });
  await recordMovement(tx, {
    hospitalId,
    bedType: BedType.GENERAL,
    previousTotal: previous.totalBeds,
    newTotal: next.totalBeds,
    previousFree: previous.freeBeds,
    newFree: next.freeBeds,
    reason: BedMovementReason.IMPORT,
    note: 'Dataset import reset the typed bed breakdown to GENERAL',
    actor,
  });
}

/**
 * Reserves one bed for a dispatch episode. The preferred category is used when
 * it has capacity; otherwise GENERAL, then the emptiest category, so a patient
 * is never refused a bed the hospital actually has. The category actually
 * reserved is returned and stored on the assignment.
 */
export async function reserveBedForCase(
  tx: Tx,
  input: {
    hospitalId: string;
    preferredType: BedType;
    requestId: string;
    actor: BedActor;
    note?: string;
  },
): Promise<{ bedType: BedType; freeBeds: number }> {
  const hospital = await lockHospital(tx, input.hospitalId);
  let rows = await tx.hospitalBed.findMany({
    where: { hospitalId: input.hospitalId },
    orderBy: { bedType: 'asc' },
  });
  if (rows.length === 0) {
    await ensureGeneralRow(tx, input.hospitalId, hospital);
    rows = await tx.hospitalBed.findMany({
      where: { hospitalId: input.hospitalId },
      orderBy: { bedType: 'asc' },
    });
  }

  const candidates = rows.filter((row) => row.freeBeds > 0);
  const chosen =
    candidates.find((row) => row.bedType === input.preferredType) ??
    candidates.find((row) => row.bedType === BedType.GENERAL) ??
    [...candidates].sort((a, b) => b.freeBeds - a.freeBeds)[0];
  if (!chosen) {
    throw new BedError(
      'NO_FREE_BEDS',
      409,
      `There are no free beds left at hospital ${input.hospitalId}.`,
    );
  }

  await tx.hospitalBed.update({
    where: {
      hospitalId_bedType: {
        hospitalId: input.hospitalId,
        bedType: chosen.bedType,
      },
    },
    data: { freeBeds: chosen.freeBeds - 1 },
  });
  const updated = await tx.hospital.update({
    where: { hospitalId: input.hospitalId },
    data: { freeBeds: hospital.free_beds - 1 },
  });

  await recordMovement(tx, {
    hospitalId: input.hospitalId,
    bedType: chosen.bedType,
    previousTotal: chosen.totalBeds,
    newTotal: chosen.totalBeds,
    previousFree: chosen.freeBeds,
    newFree: chosen.freeBeds - 1,
    reason: BedMovementReason.RESERVED,
    requestId: input.requestId,
    note:
      input.note ??
      (chosen.bedType === input.preferredType
        ? `Reserved ${BED_TYPE_LABELS[chosen.bedType]} bed for ${input.requestId}`
        : `Preferred ${BED_TYPE_LABELS[input.preferredType]} was full; reserved ${BED_TYPE_LABELS[chosen.bedType]} for ${input.requestId}`),
    actor: input.actor,
  });

  return { bedType: chosen.bedType, freeBeds: updated.freeBeds };
}

/** Returns one bed to its category when a case closes or is reassigned. */
export async function releaseBedForCase(
  tx: Tx,
  input: {
    hospitalId: string;
    bedType: BedType;
    requestId: string;
    actor: BedActor;
    note?: string;
  },
): Promise<{ freeBeds: number; released: boolean }> {
  const hospital = await lockHospital(tx, input.hospitalId);
  const row = await tx.hospitalBed.findUnique({
    where: {
      hospitalId_bedType: { hospitalId: input.hospitalId, bedType: input.bedType },
    },
  });

  let released = false;
  if (row && row.freeBeds < row.totalBeds) {
    await tx.hospitalBed.update({
      where: {
        hospitalId_bedType: { hospitalId: input.hospitalId, bedType: input.bedType },
      },
      data: { freeBeds: row.freeBeds + 1 },
    });
    released = true;
  }

  const updated = await tx.hospital.update({
    where: { hospitalId: input.hospitalId },
    data: {
      freeBeds: released
        ? Math.min(hospital.total_beds, hospital.free_beds + 1)
        : hospital.free_beds,
    },
  });

  if (released && row) {
    await recordMovement(tx, {
      hospitalId: input.hospitalId,
      bedType: input.bedType,
      previousTotal: row.totalBeds,
      newTotal: row.totalBeds,
      previousFree: row.freeBeds,
      newFree: row.freeBeds + 1,
      reason: BedMovementReason.RELEASED,
      requestId: input.requestId,
      note:
        input.note ??
        `Released ${BED_TYPE_LABELS[input.bedType]} bed after ${input.requestId}`,
      actor: input.actor,
    });
  }

  return { freeBeds: updated.freeBeds, released };
}
