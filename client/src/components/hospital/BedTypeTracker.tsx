import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  BedDouble,
  CheckCircle2,
  History,
  Loader2,
  Minus,
  Plus,
} from 'lucide-react';
import { Card, CardHeader } from '../ui/Card';
import { api, describeApiError } from '../../lib/api';
import type { BedInventory, BedType } from '../../lib/types';
import { useRealtime } from '../../lib/realtime';

const BED_TYPES: { value: BedType; label: string; hint: string }[] = [
  { value: 'GENERAL', label: 'General ward', hint: 'Ordinary inpatient beds' },
  { value: 'ICU', label: 'ICU', hint: 'Intensive / critical care' },
  { value: 'EMERGENCY', label: 'Emergency', hint: 'Resuscitation and casualty' },
  { value: 'PEDIATRIC', label: 'Paediatric', hint: 'Children and infants' },
  { value: 'MATERNITY', label: 'Maternity', hint: 'Labour and postnatal' },
  { value: 'ISOLATION', label: 'Isolation', hint: 'Infection control' },
];

const REASON_LABEL: Record<string, string> = {
  ADDED: 'Beds added',
  ADJUSTED: 'Capacity adjusted',
  RESERVED: 'Bed reserved',
  RELEASED: 'Bed released',
  IMPORT: 'Dataset import',
};

/**
 * Typed bed inventory and ledger. Adding a category here immediately raises the
 * hospital's aggregate capacity, and dispatch/pre-booking reservations appear
 * as RESERVED/RELEASED rows so staff can trace every occupied bed.
 */
export function BedTypeTracker({ onChanged }: { onChanged?: () => void }) {
  const [inventory, setInventory] = useState<BedInventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bedType, setBedType] = useState<BedType>('ICU');
  const [count, setCount] = useState('');
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [working, setWorking] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await api.get<BedInventory>('/hospital/beds');
      setInventory(response.data);
      setError(null);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useRealtime(() => {
    void load();
  });

  const addBeds = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const amount = Number(count);
    if (!Number.isInteger(amount) || amount < 1 || amount > 500) {
      setError('Enter a whole number of beds between 1 and 500.');
      return;
    }
    setAdding(true);
    try {
      const response = await api.post<BedInventory>('/hospital/beds', {
        bedType,
        count: amount,
        note: note.trim() || undefined,
      });
      setInventory(response.data);
      setNotice(response.data.message ?? 'Beds added.');
      setCount('');
      setNote('');
      onChanged?.();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setAdding(false);
    }
  };

  const adjustFree = async (type: BedType, nextFree: number, label: string) => {
    setWorking(type);
    setError(null);
    setNotice(null);
    try {
      const response = await api.patch<BedInventory>(`/hospital/beds/${type}`, {
        freeBeds: nextFree,
        note: `Marked ${label} bed ${nextFree > (inventory?.beds.find((row) => row.bedType === type)?.freeBeds ?? nextFree) ? 'free' : 'occupied'} from the bed tracker`,
      });
      setInventory(response.data);
      setNotice(response.data.message ?? 'Bed occupancy updated.');
      onChanged?.();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  return (
    <Card>
      <CardHeader
        title="Bed types & tracking"
        subtitle="ICU, general, emergency and specialty capacity with a full bed ledger"
        icon={BedDouble}
        action={
          inventory ? (
            <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
              {inventory.freeBeds} free of {inventory.totalBeds}
            </span>
          ) : null
        }
      />
      <div className="card-pad space-y-4">
        <form
          onSubmit={(event) => void addBeds(event)}
          className="grid gap-3 rounded-xl border border-ink-200/70 bg-canvas/50 p-3 sm:grid-cols-[1.2fr_0.7fr_1.4fr_auto]"
        >
          <div>
            <label htmlFor="newBedType" className="label">
              Bed type
            </label>
            <select
              id="newBedType"
              className="input"
              value={bedType}
              onChange={(event) => setBedType(event.target.value as BedType)}
            >
              {BED_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label} - {option.hint}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="newBedCount" className="label">
              How many
            </label>
            <input
              id="newBedCount"
              className="input"
              inputMode="numeric"
              placeholder="e.g. 6"
              value={count}
              onChange={(event) => setCount(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="newBedNote" className="label">
              Note (optional)
            </label>
            <input
              id="newBedNote"
              className="input"
              maxLength={300}
              placeholder="e.g. Second-floor ICU expansion"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="flex items-end">
            <button type="submit" className="btn-primary w-full" disabled={adding}>
              {adding ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Plus size={15} />
              )}
              Add beds
            </button>
          </div>
        </form>

        {error ? (
          <p className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}
          </p>
        ) : null}
        {notice ? (
          <p className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800">
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {notice}
          </p>
        ) : null}

        {loading && !inventory ? (
          <p className="flex items-center gap-2 text-[12px] text-ink-500">
            <Loader2 size={15} className="animate-spin" /> Loading bed tracking…
          </p>
        ) : null}

        {inventory ? (
          <>
            {inventory.beds.length === 0 ? (
              <p className="rounded-xl bg-ink-100/70 px-3 py-2.5 text-[11.5px] text-ink-600">
                No typed beds yet. Add ICU, general or another category above - the
                aggregate capacity updates with it.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left">
                  <thead>
                    <tr className="border-b border-ink-200/70 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-400">
                      <th className="pb-1.5">Bed type</th>
                      <th className="pb-1.5 text-right">Total</th>
                      <th className="pb-1.5 text-right">Free</th>
                      <th className="pb-1.5 text-right">Occupied</th>
                      <th className="pb-1.5 pl-4">Occupancy</th>
                      <th className="pb-1.5 text-right">Track</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.beds.map((row) => (
                      <tr key={row.bedType} className="border-b border-ink-200/50 align-middle">
                        <td className="py-2 text-[12px] font-semibold text-ink-900">
                          {row.label}
                        </td>
                        <td className="py-2 text-right text-[12px] tabular-nums text-ink-700">
                          {row.totalBeds}
                        </td>
                        <td className="py-2 text-right text-[12px] font-semibold tabular-nums text-emerald-700">
                          {row.freeBeds}
                        </td>
                        <td className="py-2 text-right text-[12px] tabular-nums text-ink-700">
                          {row.occupiedBeds}
                        </td>
                        <td className="py-2 pl-4">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-ink-200">
                              <div
                                className={`h-full rounded-full ${
                                  row.occupancyPercent >= 90
                                    ? 'bg-critical'
                                    : row.occupancyPercent >= 70
                                      ? 'bg-amber-500'
                                      : 'bg-stable'
                                }`}
                                style={{ width: `${row.occupancyPercent}%` }}
                              />
                            </div>
                            <span className="text-[10.5px] tabular-nums text-ink-500">
                              {row.occupancyPercent}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              className="rounded-md border border-ink-200 p-1 text-ink-600 transition hover:border-amber-300 hover:text-amber-700 disabled:opacity-40"
                              aria-label={`Mark one ${row.label} bed occupied`}
                              title="Mark one bed occupied"
                              disabled={
                                row.freeBeds <= 0 || working === row.bedType
                              }
                              onClick={() =>
                                void adjustFree(
                                  row.bedType,
                                  row.freeBeds - 1,
                                  row.label,
                                )
                              }
                            >
                              <Minus size={12} />
                            </button>
                            <button
                              type="button"
                              className="rounded-md border border-ink-200 p-1 text-ink-600 transition hover:border-emerald-300 hover:text-emerald-700 disabled:opacity-40"
                              aria-label={`Mark one ${row.label} bed free`}
                              title="Mark one bed free"
                              disabled={
                                row.freeBeds >= row.totalBeds ||
                                working === row.bedType
                              }
                              onClick={() =>
                                void adjustFree(
                                  row.bedType,
                                  row.freeBeds + 1,
                                  row.label,
                                )
                              }
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div>
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-500">
                <History size={12} /> Bed tracking ledger
              </p>
              {inventory.movements.length === 0 ? (
                <p className="mt-1 text-[11px] text-ink-400">
                  No bed movements recorded yet.
                </p>
              ) : (
                <ul className="mt-1.5 max-h-[220px] divide-y divide-ink-200/50 overflow-y-auto scroll-slim">
                  {inventory.movements.map((movement) => (
                    <li key={movement.movementId} className="py-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-semibold text-ink-800">
                          {REASON_LABEL[movement.reason] ?? movement.reason}
                        </span>
                        <span className="text-ink-500">{movement.label}</span>
                        <span className="tabular-nums text-ink-600">
                          free {movement.previousFree} → {movement.newFree}
                          {movement.deltaTotal !== 0
                            ? ` · total ${movement.previousTotal} → ${movement.newTotal}`
                            : ''}
                        </span>
                        {movement.requestId ? (
                          <span className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[9.5px] text-ink-600">
                            {movement.requestId}
                          </span>
                        ) : null}
                        <span className="ml-auto text-[10px] text-ink-400">
                          {movement.actorName} ·{' '}
                          {new Date(movement.createdAt).toLocaleString('en-IN')}
                        </span>
                      </div>
                      {movement.note ? (
                        <p className="mt-0.5 text-[10.5px] text-ink-400">
                          {movement.note}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}
