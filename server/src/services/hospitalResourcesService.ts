import { Prisma, StockKind, StockMovementReason } from '@prisma/client';
import { prisma } from '../db/prisma';
import type { HospitalResourcesInput } from '../validation/hospitalResources';
import type { HospitalDatasetInput } from '../validation/hospitalDataset';
import {
  applyAggregateBedEdit,
  replaceBedInventory,
} from './bedService';
import {
  buildStockAlerts,
  defaultMinimum,
  type StockAlert,
  type StockItemKind,
} from './stockLevels';

export class HospitalResourceError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HospitalResourceError';
  }
}

/** The signed-in staff member responsible for a change, taken from the session. */
export interface ResourceActor {
  userId: string;
  username: string;
}

type Tx = Prisma.TransactionClient;

export interface HospitalResourcesPayload {
  status: 'updated';
  hospital: {
    hospitalId: string;
    name: string;
    freeBeds: number;
    totalBeds: number;
    bloodStock: { group: string; units: number; minimum: number }[];
    medicineStock: { medicine: string; units: number; minimum: number }[];
  };
  alerts: StockAlert[];
  changes: {
    totalBeds: number | null;
    freeBeds: number | null;
    bloodStock: number;
    medicineStock: number;
  };
}

export async function getHospitalResources(hospitalId: string) {
  const hospital = await prisma.hospital.findUnique({
    where: { hospitalId },
    include: {
      bloodStock: { orderBy: { bloodGroup: 'asc' } },
      medicineStock: { orderBy: { medicine: 'asc' } },
    },
  });
  if (!hospital) return null;

  return {
    hospital: serializeResources(hospital),
    alerts: buildStockAlerts(hospital),
    limits: { maxUnits: 9999 },
  };
}

/**
 * Gate 1 / FR-07: hospital staff keep beds, blood and medicine current.
 *
 * The hospital row is locked FOR UPDATE for the whole edit - the same row the
 * assignment transaction locks before decrementing free beds - so an edit and a
 * dispatch can never interleave into an impossible count. All requested changes
 * are applied in one transaction; a failed medicine lookup rolls everything back.
 *
 * Every unit change writes an append-only stock movement (before, after, delta,
 * reason, actor) and the whole edit writes one audit entry.
 */
export async function updateHospitalResources(
  hospitalId: string,
  input: HospitalResourcesInput,
  actor: ResourceActor,
): Promise<HospitalResourcesPayload> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ total_beds: number }[]>`
      SELECT total_beds FROM hospital WHERE hospital_id = ${hospitalId} FOR UPDATE`;
    if (locked.length === 0) {
      throw new HospitalResourceError(
        'HOSPITAL_NOT_FOUND',
        404,
        `No hospital exists with id ${hospitalId}.`,
      );
    }

    const hospital = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId },
      include: { bloodStock: true, medicineStock: true },
    });

    // Total and free beds are checked together so a lower licensed count can
    // never leave more free beds than the hospital actually has.
    const nextTotalBeds = input.totalBeds ?? hospital.totalBeds;
    const nextFreeBeds = input.freeBeds ?? hospital.freeBeds;
    if (input.totalBeds !== undefined && nextTotalBeds < nextFreeBeds) {
      throw new HospitalResourceError(
        'TOTAL_BEDS_BELOW_FREE_BEDS',
        400,
        `Total beds cannot be lower than the ${nextFreeBeds} free beds. Lower free beds first.`,
      );
    }
    if (input.freeBeds !== undefined && nextFreeBeds > nextTotalBeds) {
      throw new HospitalResourceError(
        'FREE_BEDS_EXCEEDS_TOTAL',
        400,
        `Free beds cannot exceed the hospital's ${nextTotalBeds} licensed beds.`,
      );
    }

    const reason = (input.reason ?? 'CORRECTION') as StockMovementReason;
    const auditParts: string[] = [];

    if (input.totalBeds !== undefined) {
      auditParts.push(`total beds ${hospital.totalBeds} -> ${input.totalBeds}`);
    }
    if (input.freeBeds !== undefined) {
      auditParts.push(`free beds ${hospital.freeBeds} -> ${input.freeBeds}`);
    }

    if (input.totalBeds !== undefined || input.freeBeds !== undefined) {
      // Keep the GENERAL typed row in step with the aggregate columns.
      await applyAggregateBedEdit(
        tx,
        hospitalId,
        { totalBeds: hospital.totalBeds, freeBeds: hospital.freeBeds },
        { totalBeds: nextTotalBeds, freeBeds: nextFreeBeds },
        { userId: actor.userId, name: actor.username },
        input.note ?? 'Edited from the bed availability form',
      );
    }

    for (const entry of input.bloodStock ?? []) {
      const existing = hospital.bloodStock.find(
        (row) => row.bloodGroup === entry.group,
      );
      const previousUnits = existing?.units ?? 0;
      const previousMinimum =
        existing?.minimum ?? defaultMinimum('BLOOD', entry.group);
      const nextUnits = entry.units ?? previousUnits;
      const nextMinimum = entry.minimum ?? previousMinimum;

      await tx.bloodStock.upsert({
        where: {
          hospitalId_bloodGroup: { hospitalId, bloodGroup: entry.group },
        },
        create: {
          hospitalId,
          bloodGroup: entry.group,
          units: nextUnits,
          minimum: nextMinimum,
        },
        update: {
          ...(entry.units !== undefined ? { units: nextUnits } : {}),
          ...(entry.minimum !== undefined ? { minimum: nextMinimum } : {}),
        },
      });

      if (entry.units !== undefined && nextUnits !== previousUnits) {
        await recordStockChange(tx, {
          hospitalId,
          kind: 'BLOOD',
          item: entry.group,
          previousUnits,
          newUnits: nextUnits,
          reason,
          note: input.note,
          actor,
        });
        auditParts.push(
          `${entry.group} blood ${previousUnits} -> ${nextUnits} units (${reason})`,
        );
      }
      if (nextMinimum !== previousMinimum) {
        auditParts.push(
          `${entry.group} minimum ${previousMinimum} -> ${nextMinimum} units`,
        );
      }
    }

    for (const entry of input.medicineStock ?? []) {
      const existing = hospital.medicineStock.find(
        (row) => row.medicine.toLowerCase() === entry.medicine.toLowerCase(),
      );
      const item = existing?.medicine ?? entry.medicine;
      const previousUnits = existing?.units ?? 0;
      const previousMinimum =
        existing?.minimum ?? defaultMinimum('MEDICINE', item);
      const nextUnits = entry.units ?? previousUnits;
      const nextMinimum = entry.minimum ?? previousMinimum;

      await tx.medicineStock.upsert({
        where: {
          hospitalId_medicine: { hospitalId, medicine: item },
        },
        create: {
          hospitalId,
          medicine: item,
          units: nextUnits,
          minimum: nextMinimum,
        },
        update: {
          ...(entry.units !== undefined ? { units: nextUnits } : {}),
          ...(entry.minimum !== undefined ? { minimum: nextMinimum } : {}),
        },
      });

      if (entry.units !== undefined && nextUnits !== previousUnits) {
        await recordStockChange(tx, {
          hospitalId,
          kind: 'MEDICINE',
          item,
          previousUnits,
          newUnits: nextUnits,
          reason,
          note: input.note,
          actor,
        });
        auditParts.push(
          `${item} ${previousUnits} -> ${nextUnits} units (${reason})`,
        );
      }
      if (nextMinimum !== previousMinimum) {
        auditParts.push(`${item} minimum ${previousMinimum} -> ${nextMinimum} units`);
      }
    }

    if (auditParts.length > 0) {
      await recordAudit(tx, {
        hospitalId,
        actor,
        action: 'RESOURCE_UPDATE',
        entity: 'resources',
        detail: auditParts.join('; '),
      });
    }

    const updated = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId },
      include: {
        bloodStock: { orderBy: { bloodGroup: 'asc' } },
        medicineStock: { orderBy: { medicine: 'asc' } },
      },
    });

    return {
      status: 'updated' as const,
      hospital: serializeResources(updated),
      alerts: buildStockAlerts(updated),
      changes: {
        totalBeds: input.totalBeds ?? null,
        freeBeds: input.freeBeds ?? null,
        bloodStock: input.bloodStock?.filter((row) => row.units !== undefined).length ?? 0,
        medicineStock:
          input.medicineStock?.filter((row) => row.units !== undefined).length ?? 0,
      },
    };
  });
}

export type DeletableResourceKind = 'blood' | 'medicine';

/** Shapes the locked hospital (and its stock) for an API response. */
function serializeResources(hospital: {
  hospitalId: string;
  name: string;
  freeBeds: number;
  totalBeds: number;
  bloodStock: { bloodGroup: string; units: number; minimum: number }[];
  medicineStock: { medicine: string; units: number; minimum: number }[];
}) {
  return {
    hospitalId: hospital.hospitalId,
    name: hospital.name,
    freeBeds: hospital.freeBeds,
    totalBeds: hospital.totalBeds,
    bloodStock: hospital.bloodStock.map((row) => ({
      group: row.bloodGroup,
      units: row.units,
      minimum: row.minimum,
    })),
    medicineStock: hospital.medicineStock.map((row) => ({
      medicine: row.medicine,
      units: row.units,
      minimum: row.minimum,
    })),
  };
}

/** Appends one row to the stock ledger. No-op when the count did not change. */
async function recordStockChange(
  tx: Tx,
  change: {
    hospitalId: string;
    kind: StockItemKind;
    item: string;
    previousUnits: number;
    newUnits: number;
    reason: StockMovementReason;
    note?: string;
    actor: ResourceActor;
  },
) {
  if (change.previousUnits === change.newUnits) return;
  await tx.stockMovement.create({
    data: {
      hospitalId: change.hospitalId,
      kind: change.kind as StockKind,
      item: change.item,
      previousUnits: change.previousUnits,
      newUnits: change.newUnits,
      delta: change.newUnits - change.previousUnits,
      reason: change.reason,
      note: change.note ?? null,
      actorUserId: change.actor.userId,
      actorName: change.actor.username,
    },
  });
}

async function recordAudit(
  tx: Tx,
  entry: {
    hospitalId: string;
    actor: ResourceActor;
    action: string;
    entity: string;
    detail: string;
  },
) {
  await tx.auditLog.create({
    data: {
      hospitalId: entry.hospitalId,
      actorUserId: entry.actor.userId,
      actorName: entry.actor.username,
      action: entry.action,
      entity: entry.entity,
      detail: entry.detail,
    },
  });
}

/**
 * Removes one tracked blood group or medicine from a hospital's dataset.
 *
 * Staff can add and update rows individually, so they must be able to remove a
 * row they no longer stock without re-importing the whole dataset. The hospital
 * row is locked for the delete, the row is scoped to the session's hospital, and
 * a row that is not tracked returns 404 instead of silently succeeding. The
 * removal is recorded in the stock ledger and the audit log.
 */
export async function deleteHospitalResource(
  hospitalId: string,
  kind: DeletableResourceKind,
  name: string,
  actor: ResourceActor,
): Promise<HospitalResourcesPayload> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ total_beds: number }[]>`
      SELECT total_beds FROM hospital WHERE hospital_id = ${hospitalId} FOR UPDATE`;
    if (locked.length === 0) {
      throw new HospitalResourceError(
        'HOSPITAL_NOT_FOUND',
        404,
        `No hospital exists with id ${hospitalId}.`,
      );
    }

    let item = name;
    let previousUnits = 0;
    if (kind === 'blood') {
      const existing = await tx.bloodStock.findUnique({
        where: {
          hospitalId_bloodGroup: { hospitalId, bloodGroup: name },
        },
      });
      if (!existing) {
        throw new HospitalResourceError(
          'BLOOD_GROUP_NOT_TRACKED',
          404,
          `${name} is not tracked for this hospital.`,
        );
      }
      previousUnits = existing.units;
      item = existing.bloodGroup;
      await tx.bloodStock.delete({
        where: {
          hospitalId_bloodGroup: { hospitalId, bloodGroup: existing.bloodGroup },
        },
      });
    } else {
      const existing = await tx.medicineStock.findFirst({
        where: { hospitalId, medicine: { equals: name, mode: 'insensitive' } },
      });
      if (!existing) {
        throw new HospitalResourceError(
          'MEDICINE_NOT_TRACKED',
          404,
          `${name} is not tracked for this hospital.`,
        );
      }
      previousUnits = existing.units;
      item = existing.medicine;
      await tx.medicineStock.delete({
        where: {
          hospitalId_medicine: {
            hospitalId,
            medicine: existing.medicine,
          },
        },
      });
    }

    await recordStockChange(tx, {
      hospitalId,
      kind: kind === 'blood' ? 'BLOOD' : 'MEDICINE',
      item,
      previousUnits,
      newUnits: 0,
      reason: StockMovementReason.REMOVAL,
      note: `Stopped tracking ${item}`,
      actor,
    });
    await recordAudit(tx, {
      hospitalId,
      actor,
      action: 'RESOURCE_DELETE',
      entity: kind === 'blood' ? 'blood_stock' : 'medicine_stock',
      detail: `Stopped tracking ${item} (last count ${previousUnits} units)`,
    });

    const updated = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId },
      include: {
        bloodStock: { orderBy: { bloodGroup: 'asc' } },
        medicineStock: { orderBy: { medicine: 'asc' } },
      },
    });

    return {
      status: 'updated' as const,
      hospital: serializeResources(updated),
      alerts: buildStockAlerts(updated),
      changes: {
        totalBeds: null,
        freeBeds: null,
        bloodStock: kind === 'blood' ? -1 : 0,
        medicineStock: kind === 'medicine' ? -1 : 0,
      },
    };
  });
}

/**
 * Replaces a hospital's complete dataset in one transaction: total beds, free
 * beds, blood units and medicine rows. Used for the first load and for a full
 * refresh from CSV or JSON; individual edits use updateHospitalResources.
 *
 * Existing safety thresholds survive a re-import. Count changes become IMPORT
 * movements and the import writes one audit entry.
 */
export async function importHospitalDataset(
  hospitalId: string,
  input: HospitalDatasetInput,
  actor: ResourceActor,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ total_beds: number }[]>`
      SELECT total_beds FROM hospital WHERE hospital_id = ${hospitalId} FOR UPDATE`;
    if (locked.length === 0) {
      throw new HospitalResourceError(
        'HOSPITAL_NOT_FOUND',
        404,
        `No hospital exists with id ${hospitalId}.`,
      );
    }

    const previous = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId },
      include: { bloodStock: true, medicineStock: true },
    });

    // The dataset is authoritative; its totals reset the typed breakdown to a
    // single GENERAL row until staff add ICU/emergency/etc. beds again.
    await replaceBedInventory(
      tx,
      hospitalId,
      { totalBeds: previous.totalBeds, freeBeds: previous.freeBeds },
      { totalBeds: input.totalBeds, freeBeds: input.freeBeds },
      { userId: actor.userId, name: actor.username },
    );

    // The dataset is authoritative: rows that are no longer present disappear.
    await tx.bloodStock.deleteMany({ where: { hospitalId } });
    await tx.medicineStock.deleteMany({ where: { hospitalId } });

    if (input.bloodStock.length > 0) {
      await tx.bloodStock.createMany({
        data: input.bloodStock.map((row) => ({
          hospitalId,
          bloodGroup: row.group,
          units: row.units,
          minimum:
            previous.bloodStock.find((stock) => stock.bloodGroup === row.group)
              ?.minimum ?? defaultMinimum('BLOOD', row.group),
        })),
      });
    }
    if (input.medicineStock.length > 0) {
      await tx.medicineStock.createMany({
        data: input.medicineStock.map((row) => ({
          hospitalId,
          medicine: row.medicine,
          units: row.units,
          minimum:
            previous.medicineStock.find(
              (stock) => stock.medicine.toLowerCase() === row.medicine.toLowerCase(),
            )?.minimum ?? defaultMinimum('MEDICINE', row.medicine),
        })),
      });
    }

    // Record every count that changed, including rows the import removed.
    const movements: Prisma.StockMovementCreateManyInput[] = [];
    const changedItems: string[] = [];

    for (const row of input.bloodStock) {
      const before =
        previous.bloodStock.find((stock) => stock.bloodGroup === row.group)?.units ?? 0;
      if (before === row.units) continue;
      movements.push({
        hospitalId,
        kind: StockKind.BLOOD,
        item: row.group,
        previousUnits: before,
        newUnits: row.units,
        delta: row.units - before,
        reason: StockMovementReason.IMPORT,
        note: 'Dataset import',
        actorUserId: actor.userId,
        actorName: actor.username,
      });
      changedItems.push(`${row.group} ${before} -> ${row.units}`);
    }
    for (const stock of previous.bloodStock) {
      if (input.bloodStock.some((row) => row.group === stock.bloodGroup)) continue;
      movements.push({
        hospitalId,
        kind: StockKind.BLOOD,
        item: stock.bloodGroup,
        previousUnits: stock.units,
        newUnits: 0,
        delta: -stock.units,
        reason: StockMovementReason.IMPORT,
        note: 'Removed by dataset import',
        actorUserId: actor.userId,
        actorName: actor.username,
      });
      changedItems.push(`${stock.bloodGroup} ${stock.units} -> 0`);
    }

    for (const row of input.medicineStock) {
      const before =
        previous.medicineStock.find(
          (stock) => stock.medicine.toLowerCase() === row.medicine.toLowerCase(),
        )?.units ?? 0;
      if (before === row.units) continue;
      movements.push({
        hospitalId,
        kind: StockKind.MEDICINE,
        item: row.medicine,
        previousUnits: before,
        newUnits: row.units,
        delta: row.units - before,
        reason: StockMovementReason.IMPORT,
        note: 'Dataset import',
        actorUserId: actor.userId,
        actorName: actor.username,
      });
      changedItems.push(`${row.medicine} ${before} -> ${row.units}`);
    }
    for (const stock of previous.medicineStock) {
      if (
        input.medicineStock.some(
          (row) => row.medicine.toLowerCase() === stock.medicine.toLowerCase(),
        )
      ) {
        continue;
      }
      movements.push({
        hospitalId,
        kind: StockKind.MEDICINE,
        item: stock.medicine,
        previousUnits: stock.units,
        newUnits: 0,
        delta: -stock.units,
        reason: StockMovementReason.IMPORT,
        note: 'Removed by dataset import',
        actorUserId: actor.userId,
        actorName: actor.username,
      });
      changedItems.push(`${stock.medicine} ${stock.units} -> 0`);
    }

    if (movements.length > 0) {
      await tx.stockMovement.createMany({ data: movements });
    }

    await recordAudit(tx, {
      hospitalId,
      actor,
      action: 'DATASET_IMPORT',
      entity: 'resources',
      detail:
        `Imported ${input.totalBeds} beds (${input.freeBeds} free), ` +
        `${input.bloodStock.length} blood groups and ${input.medicineStock.length} medicines.` +
        (changedItems.length > 0 ? ` Changes: ${changedItems.join('; ')}.` : ''),
    });

    const updated = await tx.hospital.findUniqueOrThrow({
      where: { hospitalId },
      include: {
        bloodStock: { orderBy: { bloodGroup: 'asc' } },
        medicineStock: { orderBy: { medicine: 'asc' } },
      },
    });

    return {
      status: 'imported' as const,
      hospital: serializeResources(updated),
      alerts: buildStockAlerts(updated),
      imported: {
        bloodStock: input.bloodStock.length,
        medicineStock: input.medicineStock.length,
      },
    };
  });
}

export interface StockHistory {
  movements: {
    movementId: string;
    kind: 'BLOOD' | 'MEDICINE';
    item: string;
    previousUnits: number;
    newUnits: number;
    delta: number;
    reason: string;
    note: string | null;
    actorName: string;
    createdAt: string;
  }[];
  audits: {
    auditId: string;
    action: string;
    entity: string;
    detail: string;
    actorName: string;
    createdAt: string;
  }[];
}

/** Newest stock movements and audit entries for one hospital. */
export async function getStockHistory(
  hospitalId: string,
  limit: number,
): Promise<StockHistory> {
  const take = Math.min(Math.max(limit, 1), 100);
  const [movements, audits] = await Promise.all([
    prisma.stockMovement.findMany({
      where: { hospitalId },
      orderBy: { createdAt: 'desc' },
      take,
    }),
    prisma.auditLog.findMany({
      where: { hospitalId },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);

  return {
    movements: movements.map((row) => ({
      movementId: row.movementId,
      kind: row.kind,
      item: row.item,
      previousUnits: row.previousUnits,
      newUnits: row.newUnits,
      delta: row.delta,
      reason: row.reason,
      note: row.note,
      actorName: row.actorName,
      createdAt: row.createdAt.toISOString(),
    })),
    audits: audits.map((row) => ({
      auditId: row.auditId,
      action: row.action,
      entity: row.entity,
      detail: row.detail,
      actorName: row.actorName,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/** Prisma's P2002 is surfaced by the route as a 409 if a race slips through. */
export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
