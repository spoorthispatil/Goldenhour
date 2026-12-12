import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  Droplets,
  MapPin,
  Navigation,
  Pill,
  Timer,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import { api, describeApiError } from '../../lib/api';
import type { BloodGroup, HospitalDashboardData } from '../../lib/types';
import { SeverityBadge } from '../ui/Badges';
import { AmbulanceTrackingPanel } from '../tracking/AmbulanceTrackingPanel';
import { EmptyState, ProgressBar } from '../ui/Card';

const BLOOD_ORDER: BloodGroup[] = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];

export function BloodInventory({
  stock,
}: {
  stock: HospitalDashboardData['bloodStock'];
}) {
  const ordered = BLOOD_ORDER.map(
    (group) =>
      stock.find((entry) => entry.group === group) ?? {
        group,
        units: 0,
        minimum: 0,
      },
  );

  return (
    <div className="grid grid-cols-2 gap-2.5 p-5 sm:grid-cols-4">
      {ordered.map((entry) => {
        const low = entry.units <= entry.minimum;
        return (
          <div
            key={entry.group}
            className={`rounded-xl border px-3 py-2.5 ${
              low ? 'border-red-200 bg-red-50/60' : 'border-ink-200/70 bg-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[12px] font-bold text-ink-900">
                <Droplets size={11} className="text-red-500" />
                {entry.group}
              </span>
              {low ? <TriangleAlert size={12} className="text-critical" /> : null}
            </div>
            <p className="mt-1.5 text-[19px] font-bold leading-none tabular-nums text-ink-900">
              {entry.units}
              <span className="ml-1 text-[10px] font-medium text-ink-400">units</span>
            </p>
            <p className="mt-1 text-[10px] text-ink-400">
              {low ? 'below minimum' : `min ${entry.minimum}`}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function MedicineInventory({
  stock,
}: {
  stock: HospitalDashboardData['medicineStock'];
}) {
  return (
    <ul className="divide-y divide-ink-200/60">
      {stock.map((entry) => {
        const percent =
          entry.minimum === 0
            ? 100
            : Math.min(100, Math.round((entry.units / (entry.minimum * 3)) * 100));
        return (
          <li key={entry.medicine} className="px-5 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-ink-800">
                <Pill size={12} className="shrink-0 text-brand-500" />
                <span className="truncate">{entry.medicine}</span>
              </span>
              <span
                className={`shrink-0 text-[12px] font-bold tabular-nums ${
                  entry.units <= entry.minimum ? 'text-critical' : 'text-ink-900'
                }`}
              >
                {entry.units}
                <span className="ml-1 text-[10px] font-medium text-ink-400">units</span>
              </span>
            </div>
            <ProgressBar
              value={percent}
              tone={entry.units <= entry.minimum ? 'danger' : 'brand'}
              className="mt-1.5"
            />
          </li>
        );
      })}
    </ul>
  );
}

/** Live countdown to the offer deadline, so the clock is visible, not implied. */
function OfferCountdown({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(
    Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)),
  );

  useEffect(() => {
    const tick = () =>
      setRemaining(
        Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)),
      );
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  if (remaining <= 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 text-[10px] font-bold uppercase text-red-700">
        <Timer size={10} /> Deadline passed - re-routing
      </span>
    );
  }

  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${
        remaining <= 60 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
      }`}
      title="If nobody answers before this, the ambulance and bed are released and the call moves to the next hospital"
    >
      <Timer size={10} /> Answer in {minutes}:{String(seconds).padStart(2, '0')}
    </span>
  );
}

export function IncomingPatients({
  incoming,
  onChanged,
}: {
  incoming: HospitalDashboardData['incoming'];
  onChanged?: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [working, setWorking] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (assignmentId: string, action: 'ACCEPT' | 'DECLINE') => {
    setWorking(`${assignmentId}:${action}`);
    setNotice(null);
    setError(null);
    try {
      const response = await api.patch<{ message: string }>(
        `/hospital/incoming/${assignmentId}/decision`,
        { action },
      );
      setNotice(response.data.message);
      onChanged?.();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  if (incoming.length === 0) {
    return (
      <EmptyState
        title="No incoming patients"
        description="When a dispatcher offers you a patient, it appears here with Accept and Decline buttons."
      />
    );
  }

  return (
    <div>
      {notice ? (
        <div className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[12px] text-emerald-800">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1">{notice}</span>
        </div>
      ) : null}
      {error ? (
        <div className="mx-5 mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12px] text-red-700">
          {error}
        </div>
      ) : null}

      <ul className="divide-y divide-ink-200/60">
        {incoming.map((patient) => (
          <li
            key={patient.requestId}
            className={`px-4 py-4 sm:px-5 ${
              patient.hospitalDecision === 'PENDING' ? 'bg-amber-50/50' : ''
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-bold text-ink-900">
                {patient.requestId}
              </span>
              <SeverityBadge severity={patient.severity} />
              {patient.hospitalDecision === 'PENDING' ? (
                <>
                  <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                    Awaiting your acceptance
                  </span>
                  {patient.offerExpiresAt ? (
                    <OfferCountdown expiresAt={patient.offerExpiresAt} />
                  ) : null}
                </>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                  <CheckCircle2 size={10} /> Accepted
                </span>
              )}
              <span className="ml-auto text-[11px] font-semibold tabular-nums text-ink-600">
                {patient.readinessScore}/100
                {patient.partialFlag ? ' · partial' : ''}
              </span>
            </div>

            <div className="mt-3 grid gap-x-4 gap-y-2 text-[11.5px] sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Patient
                </p>
                <p className="mt-0.5 font-semibold text-ink-800">
                  {patient.patientName}
                </p>
                <p className="text-ink-400">{patient.patientAge} years</p>
              </div>
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Requirements
                </p>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {patient.bloodGroupNeeded ? (
                    <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                      {patient.bloodGroupNeeded}
                    </span>
                  ) : null}
                  {patient.medicineNeeded ? (
                    <span className="max-w-[130px] truncate rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600">
                      {patient.medicineNeeded}
                    </span>
                  ) : null}
                  {!patient.bloodGroupNeeded && !patient.medicineNeeded ? (
                    <span className="text-ink-400">Bed only</span>
                  ) : null}
                </div>
              </div>
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Ambulance
                </p>
                <p className="mt-0.5 font-semibold text-ink-800">
                  {patient.ambulanceRegNo}
                </p>
                <p className="flex items-center gap-1 text-ink-400">
                  <MapPin size={10} /> {patient.ambulanceDistanceKm} km at dispatch
                </p>
              </div>
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Live ETA
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-[15px] font-bold tabular-nums text-ink-900">
                  <Timer size={12} className="text-ink-400" />
                  {patient.liveEtaMinutes ?? patient.etaMinutes} min
                </p>
                <p className="flex items-center gap-1 text-ink-400">
                  <Clock3 size={10} />
                  {patient.phase === 'TO_HOSPITAL' ? 'to your hospital' : 'to patient'}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-200/60 pt-3">
              {patient.hospitalDecision === 'PENDING' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void decide(patient.assignmentId, 'ACCEPT')}
                    disabled={working.startsWith(patient.assignmentId)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <CheckCircle2 size={13} />
                    {working === `${patient.assignmentId}:ACCEPT`
                      ? 'Accepting…'
                      : 'Accept patient'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void decide(patient.assignmentId, 'DECLINE')}
                    disabled={working.startsWith(patient.assignmentId)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-[11.5px] font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
                  >
                    <XCircle size={13} /> Decline
                  </button>
                  <span className="text-[10.5px] text-ink-400">
                    Declining releases the ambulance and bed and returns the call to the
                    dispatcher queue.
                  </span>
                </>
              ) : (
                <span className="text-[10.5px] text-ink-500">
                  Accepted by your hospital. Accepting confirms this patient for your
                  emergency department.
                </span>
              )}

              <button
                type="button"
                onClick={() =>
                  setExpanded(expanded === patient.requestId ? null : patient.requestId)
                }
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-ink-200 px-2.5 py-1 text-[10.5px] font-semibold text-brand-600 transition hover:border-brand-300 hover:bg-brand-50"
              >
                <Navigation size={11} />
                {expanded === patient.requestId ? 'Hide live map' : 'View live map'}
              </button>
            </div>

            {expanded === patient.requestId ? (
              <div className="mt-3">
                <AmbulanceTrackingPanel requestId={patient.requestId} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WaitingCalls({
  waiting,
}: {
  waiting: HospitalDashboardData['waiting'];
}) {
  if (waiting.length === 0) {
    return (
      <EmptyState
        title="No calls waiting"
        description="New patient calls appear here the moment they enter the dispatcher queue."
      />
    );
  }

  return (
    <ul className="divide-y divide-ink-200/60">
      {waiting.map((call) => (
        <li key={call.requestId} className="flex flex-wrap items-center gap-3 px-5 py-3">
          <div className="min-w-[170px] flex-1">
            <p className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-900">
              {call.requestId}
              <SeverityBadge severity={call.severity} />
            </p>
            <p className="mt-0.5 text-[11px] text-ink-500">
              {call.patientName}, {call.patientAge} · {call.area}
            </p>
          </div>
          <div className="text-[11px] text-ink-600">
            <p className="flex items-center gap-1">
              <MapPin size={10} /> {call.distanceKm} km away
            </p>
            <p className="flex items-center gap-1 text-ink-400">
              <Clock3 size={10} /> waiting {call.waitingMinutes} min
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-600">
              {call.bedTypeNeeded}
            </span>
            {call.bloodGroupNeeded ? (
              <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                {call.bloodGroupNeeded}
              </span>
            ) : null}
            {call.medicineNeeded ? (
              <span className="max-w-[110px] truncate rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600">
                {call.medicineNeeded}
              </span>
            ) : null}
          </div>
          <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">
            Waiting for dispatcher
          </span>
        </li>
      ))}
    </ul>
  );
}
