import type { BloodGroup } from '../types';

export type StockItemKind = 'BLOOD' | 'MEDICINE';

export interface StockAlert {
  kind: StockItemKind;
  item: string;
  units: number;
  minimum: number;
  /** How many units below the safety threshold the item currently is. */
  shortfall: number;
}

/** Default safety thresholds applied when a row is first tracked. */
export const BLOOD_MINIMUMS: Record<BloodGroup, number> = {
  'O+': 10,
  'O-': 3,
  'A+': 8,
  'A-': 3,
  'B+': 8,
  'B-': 3,
  'AB+': 3,
  'AB-': 2,
};

export const DEFAULT_MEDICINE_MINIMUM = 10;

export function defaultMinimum(kind: StockItemKind, item: string): number {
  if (kind === 'BLOOD') {
    return BLOOD_MINIMUMS[item as BloodGroup] ?? 0;
  }
  return DEFAULT_MEDICINE_MINIMUM;
}

/**
 * A row is low when its units sit at or below the hospital's threshold. A
 * threshold of 0 disables the warning for that row, so untracked stock does not
 * flood the alert list.
 */
export function buildStockAlerts(hospital: {
  bloodStock: { bloodGroup: string; units: number; minimum: number }[];
  medicineStock: { medicine: string; units: number; minimum: number }[];
}): StockAlert[] {
  const alerts: StockAlert[] = [
    ...hospital.bloodStock.map((row) => ({
      kind: 'BLOOD' as const,
      item: row.bloodGroup,
      units: row.units,
      minimum: row.minimum,
    })),
    ...hospital.medicineStock.map((row) => ({
      kind: 'MEDICINE' as const,
      item: row.medicine,
      units: row.units,
      minimum: row.minimum,
    })),
  ]
    .filter((row) => row.minimum > 0 && row.units <= row.minimum)
    .map((row) => ({
      ...row,
      shortfall: row.minimum - row.units,
    }));

  return alerts.sort(
    (a, b) => b.shortfall - a.shortfall || a.item.localeCompare(b.item),
  );
}
