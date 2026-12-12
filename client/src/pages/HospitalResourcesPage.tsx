import { useCallback, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  BedDouble,
  CheckCircle2,
  Droplets,
  FileUp,
  History,
  Info,
  Pill,
  PlusCircle,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { BedTypeTracker } from '../components/hospital/BedTypeTracker';
import { PageHeader } from '../components/layout/PageHeader';
import {
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingBlock,
} from '../components/ui/Card';
import { StatCard } from '../components/ui/StatCard';
import { api, describeApiError } from '../lib/api';
import type {
  HospitalResourcesData,
  HospitalResourcesResponse,
  HospitalStockHistory,
  StockChangeReason,
} from '../lib/types';

const MAX_UNITS = 9999;
const MAX_TOTAL_BEDS = 20000;

const AUDIT_LABELS: Record<string, string> = {
  RESOURCE_UPDATE: 'Stock edited',
  DATASET_IMPORT: 'Dataset imported',
  RESOURCE_DELETE: 'Stock row removed',
};

export function HospitalResourcesPage() {
  const [data, setData] = useState<HospitalResourcesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [totalBeds, setTotalBeds] = useState('');
  const [freeBeds, setFreeBeds] = useState('');
  const [blood, setBlood] = useState<Record<string, string>>({});
  const [medicine, setMedicine] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [addBloodGroup, setAddBloodGroup] = useState('');
  const [addBloodUnits, setAddBloodUnits] = useState('');
  const [addMedicineName, setAddMedicineName] = useState('');
  const [addMedicineUnits, setAddMedicineUnits] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [minimum, setMinimum] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<StockChangeReason>('CORRECTION');
  const [note, setNote] = useState('');
  const [history, setHistory] = useState<HospitalStockHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [addBloodMinimum, setAddBloodMinimum] = useState('');
  const [addMedicineMinimum, setAddMedicineMinimum] = useState('');

  const hydrate = useCallback((payload: HospitalResourcesData) => {
    setData(payload);
    setTotalBeds(String(payload.hospital.totalBeds));
    setFreeBeds(String(payload.hospital.freeBeds));
    setBlood(
      Object.fromEntries(
        payload.hospital.bloodStock.map((row) => [row.group, String(row.units)]),
      ),
    );
    setMedicine(
      Object.fromEntries(
        payload.hospital.medicineStock.map((row) => [row.medicine, String(row.units)]),
      ),
    );
    setMinimum(
      Object.fromEntries([
        ...payload.hospital.bloodStock.map((row) => [
          `blood:${row.group}`,
          String(row.minimum),
        ]),
        ...payload.hospital.medicineStock.map((row) => [
          `medicine:${row.medicine}`,
          String(row.minimum),
        ]),
      ]),
    );
    setErrors({});
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const response = await api.get<HospitalStockHistory>(
        '/hospital/resources/history',
        { params: { limit: 25 } },
      );
      setHistory(response.data);
      setHistoryError(null);
    } catch (err) {
      setHistoryError(describeApiError(err));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<HospitalResourcesData>('/hospital/resources');
      hydrate(response.data);
      setLoadError(null);
      void loadHistory();
    } catch (err) {
      setLoadError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  }, [hydrate, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = Boolean(
    data &&
      (Number(totalBeds) !== data.hospital.totalBeds ||
        Number(freeBeds) !== data.hospital.freeBeds ||
        data.hospital.bloodStock.some(
          (row) =>
            Number(blood[row.group]) !== row.units ||
            Number(minimum[`blood:${row.group}`]) !== row.minimum,
        ) ||
        data.hospital.medicineStock.some(
          (row) =>
            Number(medicine[row.medicine]) !== row.units ||
            Number(minimum[`medicine:${row.medicine}`]) !== row.minimum,
        )),
  );

  const lowBloodCount = data
    ? data.hospital.bloodStock.filter(
        (row) =>
          Number(blood[row.group]) <=
          Number(minimum[`blood:${row.group}`] ?? row.minimum),
      ).length
    : 0;
  const lowMedicineCount = data
    ? data.hospital.medicineStock.filter(
        (row) =>
          Number(medicine[row.medicine]) <=
          Number(minimum[`medicine:${row.medicine}`] ?? row.minimum),
      ).length
    : 0;

  const validate = (): boolean => {
    if (!data) return false;
    const next: Record<string, string> = {};

    const licensed = Number(totalBeds);
    if (totalBeds.trim() === '' || !Number.isInteger(licensed)) {
      next.totalBeds = 'Enter a whole number of licensed beds.';
    } else if (licensed < 1 || licensed > MAX_TOTAL_BEDS) {
      next.totalBeds = `Total beds must be between 1 and ${MAX_TOTAL_BEDS}.`;
    }

    const beds = Number(freeBeds);
    if (freeBeds.trim() === '' || !Number.isInteger(beds)) {
      next.freeBeds = 'Enter a whole number of free beds.';
    } else if (beds < 0) {
      next.freeBeds = 'Free beds cannot be negative.';
    } else if (!next.totalBeds && beds > licensed) {
      next.freeBeds = `Cannot exceed the ${licensed} licensed beds.`;
    }

    for (const row of data.hospital.bloodStock) {
      const raw = blood[row.group] ?? '';
      const units = Number(raw);
      if (raw.trim() === '' || !Number.isInteger(units)) {
        next[`blood:${row.group}`] = 'Whole number required.';
      } else if (units < 0 || units > MAX_UNITS) {
        next[`blood:${row.group}`] = `0-${MAX_UNITS} only.`;
      }

      const rawMin = minimum[`blood:${row.group}`] ?? '';
      const min = Number(rawMin);
      if (rawMin.trim() === '' || !Number.isInteger(min)) {
        next[`blood-min:${row.group}`] = 'Whole number required.';
      } else if (min < 0 || min > MAX_UNITS) {
        next[`blood-min:${row.group}`] = `0-${MAX_UNITS} only.`;
      }
    }
    for (const row of data.hospital.medicineStock) {
      const raw = medicine[row.medicine] ?? '';
      const units = Number(raw);
      if (raw.trim() === '' || !Number.isInteger(units)) {
        next[`medicine:${row.medicine}`] = 'Whole number required.';
      } else if (units < 0 || units > MAX_UNITS) {
        next[`medicine:${row.medicine}`] = `0-${MAX_UNITS} only.`;
      }

      const rawMin = minimum[`medicine:${row.medicine}`] ?? '';
      const min = Number(rawMin);
      if (rawMin.trim() === '' || !Number.isInteger(min)) {
        next[`medicine-min:${row.medicine}`] = 'Whole number required.';
      } else if (min < 0 || min > MAX_UNITS) {
        next[`medicine-min:${row.medicine}`] = `0-${MAX_UNITS} only.`;
      }
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const addBloodStock = async () => {
    setAddError(null);
    const units = Number(addBloodUnits);
    if (!addBloodGroup) {
      setAddError('Choose a blood group.');
      return;
    }
    if (!Number.isInteger(units) || units < 0 || units > MAX_UNITS) {
      setAddError(`Units must be a whole number between 0 and ${MAX_UNITS}.`);
      return;
    }
    const min =
      addBloodMinimum.trim() === '' ? undefined : Number(addBloodMinimum);
    if (
      min !== undefined &&
      (!Number.isInteger(min) || min < 0 || min > MAX_UNITS)
    ) {
      setAddError(`Minimum must be a whole number between 0 and ${MAX_UNITS}.`);
      return;
    }
    setAdding(true);
    try {
      await api.patch('/hospital/resources', {
        bloodStock: [
          { group: addBloodGroup, units, ...(min !== undefined ? { minimum: min } : {}) },
        ],
      });
      setAddBloodGroup('');
      setAddBloodUnits('');
      setAddBloodMinimum('');
      setSavedAt(new Date());
      await load();
    } catch (err) {
      setAddError(describeApiError(err));
    } finally {
      setAdding(false);
    }
  };

  const addMedicine = async () => {
    setAddError(null);
    const name = addMedicineName.trim();
    const units = Number(addMedicineUnits);
    if (name.length < 3 || name.length > 80) {
      setAddError('Medicine name must be 3-80 characters.');
      return;
    }
    if (!Number.isInteger(units) || units < 0 || units > MAX_UNITS) {
      setAddError(`Units must be a whole number between 0 and ${MAX_UNITS}.`);
      return;
    }
    const min =
      addMedicineMinimum.trim() === '' ? undefined : Number(addMedicineMinimum);
    if (
      min !== undefined &&
      (!Number.isInteger(min) || min < 0 || min > MAX_UNITS)
    ) {
      setAddError(`Minimum must be a whole number between 0 and ${MAX_UNITS}.`);
      return;
    }
    setAdding(true);
    try {
      await api.patch('/hospital/resources', {
        medicineStock: [
          { medicine: name, units, ...(min !== undefined ? { minimum: min } : {}) },
        ],
      });
      setAddMedicineName('');
      setAddMedicineUnits('');
      setAddMedicineMinimum('');
      setSavedAt(new Date());
      await load();
    } catch (err) {
      setAddError(describeApiError(err));
    } finally {
      setAdding(false);
    }
  };

  const removeResource = async (kind: 'blood' | 'medicine', name: string) => {
    setDeleteError(null);
    setDeleting(true);
    try {
      await api.delete(
        kind === 'blood'
          ? `/hospital/resources/blood/${encodeURIComponent(name)}`
          : `/hospital/resources/medicine/${encodeURIComponent(name)}`,
      );
      setPendingDelete(null);
      setSavedAt(new Date());
      await load();
    } catch (err) {
      setDeleteError(describeApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  const save = async () => {
    if (!data) return;
    setSaveError(null);
    setFieldErrors([]);
    setSaveMessage(null);
    if (!validate()) return;

    const payload: {
      totalBeds?: number;
      freeBeds?: number;
      bloodStock?: { group: string; units: number; minimum: number }[];
      medicineStock?: { medicine: string; units: number; minimum: number }[];
      reason?: StockChangeReason;
      note?: string;
    } = {};

    if (Number(totalBeds) !== data.hospital.totalBeds) {
      payload.totalBeds = Number(totalBeds);
    }
    if (Number(freeBeds) !== data.hospital.freeBeds) {
      payload.freeBeds = Number(freeBeds);
    }
    const bloodChanges = data.hospital.bloodStock
      .filter(
        (row) =>
          Number(blood[row.group]) !== row.units ||
          Number(minimum[`blood:${row.group}`]) !== row.minimum,
      )
      .map((row) => ({
        group: row.group,
        units: Number(blood[row.group]),
        minimum: Number(minimum[`blood:${row.group}`]),
      }));
    if (bloodChanges.length > 0) payload.bloodStock = bloodChanges;

    const medicineChanges = data.hospital.medicineStock
      .filter(
        (row) =>
          Number(medicine[row.medicine]) !== row.units ||
          Number(minimum[`medicine:${row.medicine}`]) !== row.minimum,
      )
      .map((row) => ({
        medicine: row.medicine,
        units: Number(medicine[row.medicine]),
        minimum: Number(minimum[`medicine:${row.medicine}`]),
      }));
    if (medicineChanges.length > 0) payload.medicineStock = medicineChanges;

    if (bloodChanges.length > 0 || medicineChanges.length > 0) {
      payload.reason = reason;
      if (note.trim()) payload.note = note.trim();
    }

    if (Object.keys(payload).length === 0) {
      setSaveMessage('No changes to save - every value already matches the database.');
      return;
    }

    setSaving(true);
    try {
      const response = await api.patch<HospitalResourcesResponse>(
        '/hospital/resources',
        payload,
      );
      setSavedAt(new Date());
      setNote('');
      await load();
      setSaveError(null);
      setFieldErrors([]);
      // Re-apply canonical values returned by the server.
      setFreeBeds(String(response.data.hospital.freeBeds));
    } catch (err) {
      if (isAxiosError<{ message?: string; errors?: { message: string }[] }>(err)) {
        const body = err.response?.data;
        if (body?.errors?.length) setFieldErrors(body.errors.map((item) => item.message));
        setSaveError(body?.message ?? describeApiError(err));
      } else {
        setSaveError(describeApiError(err));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell
      title="Beds & resources"
      subtitle="Keep bed availability, blood units and medicine stock current"
      onRefresh={() => void load()}
    >
      <Link
        to="/hospital"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to hospital dashboard
      </Link>

      <PageHeader
        eyebrow="Hospital update"
        title="Edit beds, blood and medicine"
        description="Every change is validated on the server and written in one transaction. Dispatcher matching reads these values immediately, so a bed or unit you remove is unavailable on the next match."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/hospital/import" className="btn-primary !px-4 !py-2">
              <FileUp size={15} /> Import full dataset
            </Link>
            <button
              type="button"
              className="btn-secondary !px-4 !py-2"
              onClick={() => void load()}
              disabled={saving}
            >
              <RefreshCw size={15} /> Reload
            </button>
          </div>
        }
      />

      {savedAt ? (
        <div className="mb-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[12px] text-emerald-800">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          <span>
            Resources saved at{' '}
            {savedAt.toLocaleTimeString('en-IN', { hour12: true })}. Bed availability and
            readiness scores already use the new values - check the command center's
            hospital matching.
          </span>
        </div>
      ) : null}

      {data && data.alerts.length > 0 ? (
        <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <p className="flex items-center gap-2 text-[12.5px] font-semibold text-red-700">
            <TriangleAlert size={15} className="shrink-0" />
            Low-stock alert: {data.alerts.length}{' '}
            {data.alerts.length === 1 ? 'item is' : 'items are'} at or below the
            safety minimum.
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {data.alerts.map((alert) => (
              <li
                key={`${alert.kind}:${alert.item}`}
                className="rounded-md border border-red-200 bg-white/80 px-2 py-1 text-[11px] font-medium text-red-700"
              >
                {alert.kind === 'BLOOD' ? `${alert.item} blood` : alert.item}:{' '}
                {alert.units} units (min {alert.minimum}, short by{' '}
                {alert.shortfall})
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {loadError && !data ? (
        <Card>
          <ErrorState message={loadError} onRetry={load} />
        </Card>
      ) : null}

      {loading && !data ? (
        <Card>
          <LoadingBlock label="Loading hospital resources" />
        </Card>
      ) : null}

      {data ? (
        <div className="space-y-5">
          {loadError ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] text-amber-800">
              Showing the last successful load. Newest attempt failed: {loadError}
            </div>
          ) : null}

          {saveError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
              <p className="flex items-start gap-2">
                <TriangleAlert size={15} className="mt-0.5 shrink-0" />
                <span>{saveError}</span>
              </p>
              {fieldErrors.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-7">
                  {fieldErrors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard
              label="Free beds"
              value={freeBeds === '' ? '-' : freeBeds}
              hint={`of ${totalBeds || data.hospital.totalBeds} licensed`}
              icon={BedDouble}
              tone="success"
            />
            <StatCard
              label="Occupied beds"
              value={Math.max(
                0,
                (Number(totalBeds) || data.hospital.totalBeds) - (Number(freeBeds) || 0),
              )}
              hint="Derived from free beds"
              icon={BedDouble}
              tone="warning"
            />
            <StatCard
              label="Blood groups low"
              value={lowBloodCount}
              hint="At or below the safety minimum"
              icon={Droplets}
              tone={lowBloodCount > 0 ? 'critical' : 'neutral'}
            />
            <StatCard
              label="Medicines low"
              value={lowMedicineCount}
              hint="At or below the safety minimum"
              icon={Pill}
              tone={lowMedicineCount > 0 ? 'critical' : 'neutral'}
            />
          </div>

          {deleteError ? (
            <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-[12px] text-red-700">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" /> {deleteError}
            </div>
          ) : null}

          <BedTypeTracker onChanged={() => void load()} />

          <div className="grid gap-5 xl:grid-cols-[1fr_1.35fr]">
            <Card>
              <CardHeader
                title="Bed availability (all types)"
                subtitle="Aggregate of every typed bed; changes adjust the GENERAL pool"
                icon={BedDouble}
              />
              <div className="card-pad space-y-4">
                <div>
                  <label htmlFor="totalBeds" className="label">
                    Total licensed beds
                  </label>
                  <input
                    id="totalBeds"
                    className={`input max-w-[140px] text-[18px] font-bold ${
                      errors.totalBeds ? 'input-invalid' : ''
                    }`}
                    inputMode="numeric"
                    value={totalBeds}
                    onChange={(event) => {
                      setTotalBeds(event.target.value);
                      setSaveMessage(null);
                      if (errors.totalBeds)
                        setErrors((prev) => ({ ...prev, totalBeds: '' }));
                    }}
                    aria-invalid={Boolean(errors.totalBeds)}
                  />
                  {errors.totalBeds ? (
                    <p className="field-error">{errors.totalBeds}</p>
                  ) : null}
                  <p className="mt-1 text-[10.5px] text-ink-400">
                    Capacity of the hospital. Free beds can never exceed this number.
                  </p>
                </div>

                <div>
                  <label htmlFor="freeBeds" className="label">
                    Free beds
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="freeBeds"
                      className={`input max-w-[140px] text-[18px] font-bold ${
                        errors.freeBeds ? 'input-invalid' : ''
                      }`}
                      inputMode="numeric"
                      value={freeBeds}
                      onChange={(event) => {
                        setFreeBeds(event.target.value);
                        setSaveMessage(null);
                        if (errors.freeBeds)
                          setErrors((prev) => ({ ...prev, freeBeds: '' }));
                      }}
                      aria-invalid={Boolean(errors.freeBeds)}
                    />
                    <span className="text-[13px] text-ink-500">
                      of {totalBeds || data.hospital.totalBeds} total
                    </span>
                  </div>
                  {errors.freeBeds ? (
                    <p className="field-error">{errors.freeBeds}</p>
                  ) : null}
                </div>

                <div className="flex items-start gap-2 rounded-xl bg-ink-100/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-600">
                  <Info size={13} className="mt-0.5 shrink-0 text-ink-400" />
                  An active assignment holds one bed. Setting this to 0 removes the
                  hospital from matching until capacity returns.
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Blood stock"
                subtitle="Units per group; red means at or below the safety minimum"
                icon={Droplets}
              />
              <div className="card-pad">
                {data.hospital.bloodStock.length === 0 ? (
                  <p className="mb-3 rounded-xl bg-ink-100/70 px-3 py-2.5 text-[11.5px] text-ink-600">
                    No blood stock yet. Import your dataset or add a group below.
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {data.hospital.bloodStock.map((row) => {
                    const value = blood[row.group] ?? '';
                    const low = Number(value) <= row.minimum;
                    return (
                      <div
                        key={row.group}
                        className={`rounded-xl border px-3 py-2.5 ${
                          low ? 'border-red-200 bg-red-50/50' : 'border-ink-200/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <label
                            htmlFor={`blood-${row.group}`}
                            className="text-[12px] font-bold text-ink-900"
                          >
                            {row.group}
                          </label>
                          <span className="flex items-center gap-1">
                            {low ? (
                              <TriangleAlert size={12} className="text-critical" />
                            ) : null}
                            {pendingDelete === `blood:${row.group}` ? (
                              <span className="flex items-center gap-1">
                                <button
                                  type="button"
                                  className="rounded px-1 text-[10px] font-bold text-critical transition hover:bg-red-50"
                                  onClick={() =>
                                    void removeResource('blood', row.group)
                                  }
                                  disabled={deleting}
                                >
                                  Remove
                                </button>
                                <button
                                  type="button"
                                  className="rounded px-1 text-[10px] text-ink-400 transition hover:bg-ink-100"
                                  onClick={() => setPendingDelete(null)}
                                  disabled={deleting}
                                >
                                  Keep
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Stop tracking ${row.group}`}
                                title={`Stop tracking ${row.group}`}
                                className="rounded p-1 text-ink-300 transition hover:bg-red-50 hover:text-critical"
                                onClick={() => {
                                  setDeleteError(null);
                                  setPendingDelete(`blood:${row.group}`);
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </span>
                        </div>
                        <input
                          id={`blood-${row.group}`}
                          className={`input mt-1.5 !py-1.5 text-[14px] font-bold tabular-nums ${
                            errors[`blood:${row.group}`] ? 'input-invalid' : ''
                          }`}
                          inputMode="numeric"
                          value={value}
                          onChange={(event) => {
                            setBlood((prev) => ({
                              ...prev,
                              [row.group]: event.target.value,
                            }));
                            if (errors[`blood:${row.group}`])
                              setErrors((prev) => ({
                                ...prev,
                                [`blood:${row.group}`]: '',
                              }));
                          }}
                          aria-invalid={Boolean(errors[`blood:${row.group}`])}
                        />
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <label
                            htmlFor={`blood-min-${row.group}`}
                            className="text-[10px] text-ink-400"
                          >
                            min
                          </label>
                          <input
                            id={`blood-min-${row.group}`}
                            className={`input !w-16 !px-1.5 !py-0.5 text-[11px] tabular-nums ${
                              errors[`blood-min:${row.group}`] ? 'input-invalid' : ''
                            }`}
                            inputMode="numeric"
                            value={minimum[`blood:${row.group}`] ?? ''}
                            onChange={(event) => {
                              setMinimum((prev) => ({
                                ...prev,
                                [`blood:${row.group}`]: event.target.value,
                              }));
                              if (errors[`blood-min:${row.group}`])
                                setErrors((prev) => ({
                                  ...prev,
                                  [`blood-min:${row.group}`]: '',
                                }));
                            }}
                            aria-invalid={Boolean(errors[`blood-min:${row.group}`])}
                          />
                        </div>
                        {errors[`blood-min:${row.group}`] ? (
                          <p className="mt-1 text-[10px] font-medium text-critical">
                            {errors[`blood-min:${row.group}`]}
                          </p>
                        ) : null}
                        {errors[`blood:${row.group}`] ? (
                          <p className="mt-1 text-[10px] font-medium text-critical">
                            {errors[`blood:${row.group}`]}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Medicine stock"
              subtitle="Units of each tracked medicine"
              icon={Pill}
              action={
                <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                  {data.hospital.medicineStock.length} tracked
                </span>
              }
            />
            <div className="card-pad grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.hospital.medicineStock.map((row) => {
                const value = medicine[row.medicine] ?? '';
                const low = Number(value) <= row.minimum;
                return (
                  <div
                    key={row.medicine}
                    className={`rounded-xl border px-3.5 py-3 ${
                      low ? 'border-red-200 bg-red-50/50' : 'border-ink-200/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`medicine-${row.medicine}`}
                        className="min-w-0 truncate text-[12.5px] font-semibold text-ink-900"
                      >
                        {row.medicine}
                      </label>
                      {pendingDelete === `medicine:${row.medicine}` ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            className="rounded px-1.5 py-0.5 text-[10px] font-bold text-critical transition hover:bg-red-50"
                            onClick={() =>
                              void removeResource('medicine', row.medicine)
                            }
                            disabled={deleting}
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            className="rounded px-1.5 py-0.5 text-[10px] text-ink-400 transition hover:bg-ink-100"
                            onClick={() => setPendingDelete(null)}
                            disabled={deleting}
                          >
                            Keep
                          </button>
                        </span>
                      ) : (
                        <span className="flex shrink-0 items-center gap-1">
                          {low ? (
                            <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-critical">
                              low
                            </span>
                          ) : null}
                          <button
                            type="button"
                            aria-label={`Stop tracking ${row.medicine}`}
                            title={`Stop tracking ${row.medicine}`}
                            className="rounded p-1 text-ink-300 transition hover:bg-red-50 hover:text-critical"
                            onClick={() => {
                              setDeleteError(null);
                              setPendingDelete(`medicine:${row.medicine}`);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        id={`medicine-${row.medicine}`}
                        className={`input !py-1.5 text-[14px] font-bold tabular-nums ${
                          errors[`medicine:${row.medicine}`] ? 'input-invalid' : ''
                        }`}
                        inputMode="numeric"
                        value={value}
                        onChange={(event) => {
                          setMedicine((prev) => ({
                            ...prev,
                            [row.medicine]: event.target.value,
                          }));
                          if (errors[`medicine:${row.medicine}`])
                            setErrors((prev) => ({
                              ...prev,
                              [`medicine:${row.medicine}`]: '',
                            }));
                        }}
                        aria-invalid={Boolean(errors[`medicine:${row.medicine}`])}
                      />
                      <div className="flex items-center gap-1">
                        <label
                          htmlFor={`medicine-min-${row.medicine}`}
                          className="text-[10px] text-ink-400"
                        >
                          min
                        </label>
                        <input
                          id={`medicine-min-${row.medicine}`}
                          className={`input !w-16 !px-1.5 !py-0.5 text-[11px] tabular-nums ${
                            errors[`medicine-min:${row.medicine}`]
                              ? 'input-invalid'
                              : ''
                          }`}
                          inputMode="numeric"
                          value={minimum[`medicine:${row.medicine}`] ?? ''}
                          onChange={(event) => {
                            setMinimum((prev) => ({
                              ...prev,
                              [`medicine:${row.medicine}`]: event.target.value,
                            }));
                            if (errors[`medicine-min:${row.medicine}`])
                              setErrors((prev) => ({
                                ...prev,
                                [`medicine-min:${row.medicine}`]: '',
                              }));
                          }}
                          aria-invalid={Boolean(
                            errors[`medicine-min:${row.medicine}`],
                          )}
                        />
                      </div>
                    </div>
                    {errors[`medicine:${row.medicine}`] ? (
                      <p className="mt-1 text-[10.5px] font-medium text-critical">
                        {errors[`medicine:${row.medicine}`]}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Add stock individually"
              subtitle="Add or update one blood group or medicine without a full import - remove a row with its bin icon"
              icon={PlusCircle}
            />
            <div className="card-pad space-y-4">
              {addError ? (
                <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                  <TriangleAlert size={14} className="mt-0.5 shrink-0" /> {addError}
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-ink-200/70 p-3.5">
                  <p className="text-[12px] font-semibold text-ink-900">Blood stock</p>
                  <div className="mt-2 flex gap-2">
                    <select
                      className="input"
                      aria-label="Blood group"
                      value={addBloodGroup}
                      onChange={(event) => setAddBloodGroup(event.target.value)}
                    >
                      <option value="">Group</option>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => (
                        <option key={group} value={group}>
                          {group}
                        </option>
                      ))}
                    </select>
                    <input
                      className="input max-w-[110px]"
                      inputMode="numeric"
                      aria-label="Blood units"
                      placeholder="Units"
                      value={addBloodUnits}
                      onChange={(event) => setAddBloodUnits(event.target.value)}
                    />
                    <input
                      className="input max-w-[80px]"
                      inputMode="numeric"
                      aria-label="Blood minimum"
                      placeholder="Min"
                      value={addBloodMinimum}
                      onChange={(event) => setAddBloodMinimum(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-secondary !px-3"
                      onClick={() => void addBloodStock()}
                      disabled={adding}
                    >
                      Add
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10.5px] text-ink-400">
                    Adding a group that exists updates its units.
                  </p>
                </div>

                <div className="rounded-xl border border-ink-200/70 p-3.5">
                  <p className="text-[12px] font-semibold text-ink-900">Medicine stock</p>
                  <div className="mt-2 flex gap-2">
                    <input
                      className="input"
                      aria-label="Medicine name"
                      placeholder="Medicine name"
                      value={addMedicineName}
                      onChange={(event) => setAddMedicineName(event.target.value)}
                    />
                    <input
                      className="input max-w-[110px]"
                      inputMode="numeric"
                      aria-label="Medicine units"
                      placeholder="Units"
                      value={addMedicineUnits}
                      onChange={(event) => setAddMedicineUnits(event.target.value)}
                    />
                    <input
                      className="input max-w-[80px]"
                      inputMode="numeric"
                      aria-label="Medicine minimum"
                      placeholder="Min"
                      value={addMedicineMinimum}
                      onChange={(event) => setAddMedicineMinimum(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-secondary !px-3"
                      onClick={() => void addMedicine()}
                      disabled={adding}
                    >
                      Add
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10.5px] text-ink-400">
                    A new name creates a new tracked medicine.
                  </p>
                </div>
              </div>
              <p className="text-[10.5px] text-ink-400">
                Individual adds and removals save immediately; unsaved edits above are
                discarded when the page reloads.
              </p>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Stock history & audit log"
              subtitle="Every count change and staff edit for this hospital, newest first"
              icon={History}
              action={
                <button
                  type="button"
                  className="text-[11px] font-semibold text-brand-600 transition hover:text-brand-700"
                  onClick={() => void loadHistory()}
                >
                  <RefreshCw size={12} className="mr-1 inline" /> Refresh
                </button>
              }
            />
            <div className="card-pad grid gap-5 xl:grid-cols-2">
              <div>
                <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wide text-ink-400">
                  Stock movements
                </p>
                {historyError ? (
                  <p className="mb-2 text-[11px] text-critical">{historyError}</p>
                ) : null}
                {!history || history.movements.length === 0 ? (
                  <EmptyState
                    title="No stock changes yet"
                    description="Saving a unit change records who changed it, the reason and the before/after count here."
                  />
                ) : (
                  <ul className="space-y-2">
                    {history.movements.map((movement) => (
                      <li
                        key={movement.movementId}
                        className="rounded-lg border border-ink-200/70 px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-semibold text-ink-800">
                            {movement.kind === 'BLOOD'
                              ? `${movement.item} blood`
                              : movement.item}
                          </span>
                          <span
                            className={`text-[11.5px] font-bold tabular-nums ${
                              movement.delta < 0 ? 'text-critical' : 'text-emerald-600'
                            }`}
                          >
                            {movement.delta > 0 ? `+${movement.delta}` : movement.delta}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-ink-500">
                          {movement.previousUnits} → {movement.newUnits} units ·{' '}
                          {movement.reason.toLowerCase()}
                          {movement.note ? ` · ${movement.note}` : ''}
                        </p>
                        <p className="text-[10px] text-ink-400">
                          {movement.actorName} ·{' '}
                          {new Date(movement.createdAt).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wide text-ink-400">
                  Audit log
                </p>
                {!history || history.audits.length === 0 ? (
                  <EmptyState
                    title="No audit entries yet"
                    description="Imports, edits, threshold changes and removals are recorded with the staff member who made them."
                  />
                ) : (
                  <ul className="space-y-2">
                    {history.audits.map((audit) => (
                      <li
                        key={audit.auditId}
                        className="rounded-lg border border-ink-200/70 px-3 py-2"
                      >
                        <p className="text-[11px] font-bold text-ink-800">
                          {AUDIT_LABELS[audit.action] ?? audit.action}
                        </p>
                        <p className="mt-0.5 text-[10.5px] break-words text-ink-600">
                          {audit.detail}
                        </p>
                        <p className="mt-0.5 text-[10px] text-ink-400">
                          {audit.actorName} ·{' '}
                          {new Date(audit.createdAt).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center gap-3 px-5 py-4">
              <div className="w-full">
                <p className="text-[11px] font-semibold text-ink-700">
                  Reason for stock changes
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <select
                    className="input max-w-[200px] !py-1.5"
                    aria-label="Stock change reason"
                    value={reason}
                    onChange={(event) =>
                      setReason(event.target.value as StockChangeReason)
                    }
                  >
                    <option value="RESTOCK">Restock / received</option>
                    <option value="USAGE">Used on patients</option>
                    <option value="CORRECTION">Correction / recount</option>
                  </select>
                  <input
                    className="input max-w-[360px] !py-1.5"
                    aria-label="Stock change note"
                    placeholder="Optional note (supplier, ward, reason)"
                    maxLength={300}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                <p className="mt-1 text-[10.5px] text-ink-400">
                  The reason and note are stored on each stock movement and the audit
                  entry; threshold-only edits are audited without a movement.
                </p>
              </div>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void save()}
                disabled={saving}
              >
                <Save size={15} /> {saving ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  if (data) hydrate(data);
                  setSaveError(null);
                  setFieldErrors([]);
                  setSaveMessage(null);
                }}
                disabled={!dirty || saving}
              >
                <SlidersHorizontal size={15} /> Discard changes
              </button>
              <p className="text-[11.5px] text-ink-400">
                {dirty ? 'Unsaved changes.' : (saveMessage ?? 'All values match the database.')}
              </p>
              <span className="ml-auto text-[11px] text-ink-400">
                Units are whole numbers, 0-{MAX_UNITS}; free beds 0-
                {totalBeds || data.hospital.totalBeds}, total beds 1-{MAX_TOTAL_BEDS}.
              </span>
            </div>
          </Card>
        </div>
      ) : null}
    </AppShell>
  );
}
