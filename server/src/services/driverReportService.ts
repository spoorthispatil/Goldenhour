import { HospitalDecision } from '@prisma/client';
import { prisma } from '../db/prisma';

/**
 * Driver case report for the dispatcher.
 *
 * One row per driver, ambulance and day. A "case" is an assignment the hospital
 * ACCEPTED, i.e. the ambulance was really sent. Offers that were declined or
 * expired never reached the road, so they are not counted.
 *
 * The driver is read from the ambulance record (ambulance.driverName) as it is
 * today, because an assignment does not store a copy of the driver.
 */

const TIME_ZONE = 'Asia/Kolkata';

export interface DriverDayRow {
  date: string; // YYYY-MM-DD in India time
  ambulanceId: string;
  regNo: string;
  driverName: string;
  driverPhone: string | null;
  cases: number;
  completed: number;
  active: number;
  reassigned: number;
}

export interface DriverTotalRow {
  ambulanceId: string;
  regNo: string;
  driverName: string;
  driverPhone: string | null;
  cases: number;
  completed: number;
  active: number;
  reassigned: number;
}

export interface DriverReport {
  from: string;
  to: string;
  totalCases: number;
  drivers: DriverTotalRow[];
  rows: DriverDayRow[];
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE });
export const dayKey = (value: Date): string => dayFormatter.format(value);

export async function buildDriverReport(from: Date, to: Date): Promise<DriverReport> {
  const assignments = await prisma.assignment.findMany({
    where: {
      hospitalDecision: HospitalDecision.ACCEPTED,
      assignedAt: { gte: from, lte: to },
    },
    select: {
      ambulanceId: true,
      assignedAt: true,
      closedAt: true,
      closedReason: true,
      ambulance: { select: { regNo: true, driverName: true, driverPhone: true } },
    },
    orderBy: { assignedAt: 'desc' },
  });

  const perDay = new Map<string, DriverDayRow>();
  const totals = new Map<string, DriverTotalRow>();

  for (const row of assignments) {
    const driverName = row.ambulance.driverName?.trim() || 'Driver not recorded';
    const date = dayKey(row.assignedAt);
    const state =
      row.closedAt === null ? 'active' : row.closedReason === 'REASSIGNED' ? 'reassigned' : 'completed';

    const dayId = `${date}|${row.ambulanceId}`;
    let day = perDay.get(dayId);
    if (!day) {
      day = {
        date,
        ambulanceId: row.ambulanceId,
        regNo: row.ambulance.regNo,
        driverName,
        driverPhone: row.ambulance.driverPhone,
        cases: 0,
        completed: 0,
        active: 0,
        reassigned: 0,
      };
      perDay.set(dayId, day);
    }
    day.cases += 1;
    day[state] += 1;

    let total = totals.get(row.ambulanceId);
    if (!total) {
      total = {
        ambulanceId: row.ambulanceId,
        regNo: row.ambulance.regNo,
        driverName,
        driverPhone: row.ambulance.driverPhone,
        cases: 0,
        completed: 0,
        active: 0,
        reassigned: 0,
      };
      totals.set(row.ambulanceId, total);
    }
    total.cases += 1;
    total[state] += 1;
  }

  return {
    from: dayKey(from),
    to: dayKey(to),
    totalCases: assignments.length,
    drivers: [...totals.values()].sort((a, b) => b.cases - a.cases || a.driverName.localeCompare(b.driverName)),
    rows: [...perDay.values()].sort(
      (a, b) => b.date.localeCompare(a.date) || a.driverName.localeCompare(b.driverName),
    ),
  };
}
