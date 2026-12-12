import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Ambulance,
  CheckCircle2,
  Loader2,
  MapPin,
  Siren,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { RequestStatusChip, SeverityBadge } from '../components/ui/Badges';
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock } from '../components/ui/Card';
import { DeviceLocationButton } from '../components/ui/DeviceLocationButton';
import { useDeviceLocation } from '../lib/useDeviceLocation';
import { api, describeApiError } from '../lib/api';
import type { BedType, BloodGroup, PatientRequest, Severity } from '../lib/types';
import { usePolledResource } from '../lib/usePolledResource';

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export function PatientAmbulancePage() {
  const { data, error, loading, refresh } = usePolledResource<{
    requests: PatientRequest[];
  }>('/patient/requests', 5000);

  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [severity, setSeverity] = useState<Severity>('HIGH');
  const [blood, setBlood] = useState('');
  const [medicine, setMedicine] = useState('');
  const [bedType, setBedType] = useState<BedType>('GENERAL');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  // Ask for the device location as soon as the page opens, so the call is
  // placed from where the patient actually is.
  const location = useDeviceLocation(
    (nextLat, nextLon) => {
      setLat(nextLat);
      setLon(nextLon);
    },
    { auto: true },
  );

  const onManualCoordinate = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    location.clear();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setReceipt(null);

    const latValue = Number(lat);
    const lonValue = Number(lon);
    if (!Number.isFinite(latValue) || latValue < -90 || latValue > 90) {
      setFormError('Latitude must be between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lonValue) || lonValue < -180 || lonValue > 180) {
      setFormError('Longitude must be between -180 and 180.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.post<{
        message: string;
        request: { requestId: string; queuePosition: number | null };
      }>('/patient/requests', {
        lat: latValue,
        lon: lonValue,
        severity,
        bloodGroupNeeded: blood || null,
        medicineNeeded: medicine.trim() || null,
        bedTypeNeeded: bedType,
      });
      setReceipt(response.data.message);
      refresh();
    } catch (err) {
      setFormError(describeApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Call an ambulance"
      subtitle="One tap: the nearest free ambulance and a hospital bed are reserved for you"
      onRefresh={refresh}
    >
      <PageHeader
        eyebrow="Emergency"
        title="Send an ambulance request"
        description="Your name, age and contact come from your patient account. Dispatch is automatic: the nearest available ambulance and the best hospital with a free bed are reserved the moment you call, and the hospital is notified that you are coming."
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_1.1fr]">
        <Card>
          <CardHeader title="Emergency details" icon={Siren} />
          <form className="card-pad space-y-4" onSubmit={(event) => void submit(event)}>
            <div>
              <label htmlFor="severity" className="label">
                How serious is it?
              </label>
              <select
                id="severity"
                className="input"
                value={severity}
                onChange={(event) => setSeverity(event.target.value as Severity)}
              >
                <option value="CRITICAL">CRITICAL - immediately life threatening</option>
                <option value="HIGH">HIGH - urgent</option>
                <option value="MEDIUM">MEDIUM - stable but needs care</option>
                <option value="LOW">LOW - non-urgent</option>
              </select>
            </div>

            <div>
              <label htmlFor="patientBedType" className="label">
                Bed type needed
              </label>
              <select
                id="patientBedType"
                className="input"
                value={bedType}
                onChange={(event) => setBedType(event.target.value as BedType)}
              >
                <option value="GENERAL">General ward</option>
                <option value="ICU">ICU / critical care</option>
                <option value="EMERGENCY">Emergency / casualty</option>
                <option value="PEDIATRIC">Paediatric</option>
                <option value="MATERNITY">Maternity</option>
                <option value="ISOLATION">Isolation</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="patientLat" className="label">
                  Latitude
                </label>
                <div className="relative">
                  <MapPin
                    size={16}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
                  />
                  <input
                    id="patientLat"
                    className="input !pl-9"
                    inputMode="decimal"
                    value={lat}
                    onChange={(event) => onManualCoordinate(setLat)(event.target.value)}
                    placeholder="15.3647"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="patientLon" className="label">
                  Longitude
                </label>
                <input
                  id="patientLon"
                  className="input"
                  inputMode="decimal"
                  value={lon}
                  onChange={(event) => onManualCoordinate(setLon)(event.target.value)}
                  placeholder="75.1240"
                />
              </div>
            </div>

            <DeviceLocationButton location={location} label="Use my current location" />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="patientBlood" className="label">
                  Blood needed (optional)
                </label>
                <select
                  id="patientBlood"
                  className="input"
                  value={blood}
                  onChange={(event) => setBlood(event.target.value)}
                >
                  <option value="">Not required</option>
                  {BLOOD_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="patientMedicine" className="label">
                  Medicine needed (optional)
                </label>
                <input
                  id="patientMedicine"
                  className="input"
                  value={medicine}
                  onChange={(event) => setMedicine(event.target.value)}
                  placeholder="Adrenaline"
                />
              </div>
            </div>

            {formError ? (
              <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {formError}
              </div>
            ) : null}

            {receipt ? (
              <div className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[12px] text-emerald-800">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> {receipt}
              </div>
            ) : null}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Sending to dispatch…
                </>
              ) : (
                <>
                  <Siren size={15} /> Call an ambulance now
                </>
              )}
            </button>
            <p className="text-[11px] leading-relaxed text-ink-400">
              This is an academic simulation and is not connected to 108. In a real
              emergency, call the public emergency number.
            </p>
          </form>
        </Card>

        <Card>
          <CardHeader
            title="My calls"
            subtitle="Status from the dispatch console"
            icon={Ambulance}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                {data?.requests.length ?? 0}
              </span>
            }
          />
          {data?.requests.some((request) => request.status === 'QUEUED') ? (
            <div className="border-b border-blue-200 bg-blue-50 px-5 py-3 text-[12px] leading-relaxed text-blue-800">
              <strong>Waiting for a free ambulance.</strong> Nothing is free this
              minute, so your call keeps its place in the priority queue and is
              dispatched automatically the moment an ambulance or bed is released.
            </div>
          ) : null}
          {loading && !data ? <LoadingBlock label="Loading your calls" /> : null}
          {error && !data ? <ErrorState message={error} onRetry={refresh} /> : null}
          {data && data.requests.length === 0 ? (
            <EmptyState
              title="No calls yet"
              description="Your emergency requests will appear here with the assigned hospital and ambulance."
            />
          ) : null}
          {data && data.requests.length > 0 ? (
            <ul className="divide-y divide-ink-200/60">
              {data.requests.map((request) => (
                <li key={request.requestId} className="px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12.5px] font-semibold text-ink-900">
                      {request.requestId}
                    </p>
                    <div className="flex items-center gap-2">
                      <SeverityBadge severity={request.severity} />
                      <RequestStatusChip status={request.status} />
                    </div>
                  </div>
                  <p className="mt-1 text-[11.5px] text-ink-500">
                    {new Date(request.createdAt).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                  <div className="mt-2 grid gap-1 text-[11px] text-ink-500">
                    <span className="flex items-center gap-1">
                      <MapPin size={11} /> {request.lat.toFixed(4)},{' '}
                      {request.lon.toFixed(4)}
                    </span>
                    <span>
                      Hospital: {request.hospitalName ?? 'matching in progress'}
                    </span>
                    <span>
                      Ambulance: {request.ambulanceRegNo ?? 'not assigned yet'}
                    </span>
                    {request.bloodGroupNeeded || request.medicineNeeded ? (
                      <span>
                        Needs:{' '}
                        {[request.bloodGroupNeeded, request.medicineNeeded]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>
    </AppShell>
  );
}
