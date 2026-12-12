import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  ArrowLeft,
  Building2,
  CheckCircle2,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, EmptyState } from '../components/ui/Card';
import { RequestStatusChip, SeverityBadge } from '../components/ui/Badges';
import { api, describeApiError } from '../lib/api';
import type {
  AmbulanceSearchData,
  AssignmentResult,
  CaseActivityItem,
  CaseHistory,
  CaseOutcome,
  EmergencyRequestListItem,
  HospitalMatchData,
} from '../lib/types';
import { useRealtime } from '../lib/realtime';

const OUTCOMES: { value: CaseOutcome; label: string }[] = [
  { value: 'TREATED_DISCHARGED', label: 'Treated and discharged' },
  { value: 'ADMITTED', label: 'Admitted to hospital' },
  { value: 'TRANSFERRED', label: 'Transferred elsewhere' },
  { value: 'DECEASED', label: 'Deceased' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const OUTCOME_LABEL = Object.fromEntries(
  OUTCOMES.map((item) => [item.value, item.label]),
) as Record<CaseOutcome, string>;

const EVENT_LABEL: Record<string, string> = {
  CREATED: 'Call registered',
  ASSIGNED: 'Dispatched',
  HOSPITAL_ACCEPTED: 'Hospital accepted',
  HOSPITAL_DECLINED: 'Hospital declined',
  REASSIGNED: 'Reassigned',
  PICKED_UP: 'Patient picked up',
  CLOSED: 'Case closed',
  REOPENED: 'Case reopened',
  OUTCOME_RECORDED: 'Outcome recorded',
};

export function CasesPage() {
  const [cases, setCases] = useState<EmergencyRequestListItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [history, setHistory] = useState<CaseHistory | null>(null);
  const [activity, setActivity] = useState<CaseActivityItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenNotice, setReopenNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const [ambulanceData, setAmbulanceData] = useState<AmbulanceSearchData | null>(null);
  const [hospitalData, setHospitalData] = useState<HospitalMatchData | null>(null);
  const [nextAmbulance, setNextAmbulance] = useState('');
  const [nextHospital, setNextHospital] = useState('');
  const [reassignError, setReassignError] = useState<string | null>(null);
  const [reassignNotice, setReassignNotice] = useState<string | null>(null);

  const loadCases = useCallback(async () => {
    try {
      const response = await api.get<{ requests: EmergencyRequestListItem[] }>(
        '/emergency-requests',
        { params: { limit: 100 } },
      );
      setCases(response.data.requests);
      setError(null);
    } catch (err) {
      setError(describeApiError(err));
    }
  }, []);

  const loadActivity = useCallback(async () => {
    try {
      const response = await api.get<{ events: CaseActivityItem[] }>(
        '/cases/activity',
        { params: { limit: 25 } },
      );
      setActivity(response.data.events);
    } catch {
      // The activity feed is supplementary; a failure must not hide the case.
    }
  }, []);

  const loadHistory = useCallback(async (requestId: string) => {
    if (!requestId) {
      setHistory(null);
      return;
    }
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const response = await api.get<CaseHistory>(
        `/emergency-requests/${requestId}/history`,
      );
      setHistory(response.data);
    } catch (err) {
      setHistoryError(describeApiError(err));
      setHistory(null);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const loadReassignOptions = useCallback(async (requestId: string) => {
    try {
      const [ambulances, hospitals] = await Promise.all([
        api.get<AmbulanceSearchData>('/ambulances/search', {
          params: { requestId, limit: 10 },
        }),
        api.get<HospitalMatchData>('/hospitals/match', { params: { requestId } }),
      ]);
      setAmbulanceData(ambulances.data);
      setHospitalData(hospitals.data);
    } catch (err) {
      setReassignError(describeApiError(err));
      setAmbulanceData(null);
      setHospitalData(null);
    }
  }, []);

  useEffect(() => {
    void loadCases();
    void loadActivity();
  }, [loadCases, loadActivity]);

  useEffect(() => {
    if (cases.length === 0) {
      setSelectedId('');
      return;
    }
    if (!cases.some((item) => item.requestId === selectedId)) {
      setSelectedId(cases[0].requestId);
    }
  }, [cases, selectedId]);

  useEffect(() => {
    void loadHistory(selectedId);
    setReopenNotice(null);
    setReassignNotice(null);
    setReassignError(null);
    setNextAmbulance('');
    setNextHospital('');
    setAmbulanceData(null);
    setHospitalData(null);
  }, [selectedId, loadHistory]);

  useRealtime(() => {
    void loadCases();
    void loadActivity();
    if (selectedId) void loadHistory(selectedId);
  });

  const selected = cases.find((item) => item.requestId === selectedId) ?? null;
  const openEpisode = history?.assignments.find((row) => !row.closedAt) ?? null;

  const reopen = async () => {
    if (!selected) return;
    setWorking(true);
    setReopenNotice(null);
    setHistoryError(null);
    try {
      const response = await api.post<{ message: string }>(
        `/emergency-requests/${selected.requestId}/reopen`,
        { reason: reopenReason.trim() || undefined },
      );
      setReopenNotice(response.data.message);
      setReopenReason('');
      await Promise.all([loadCases(), loadHistory(selected.requestId), loadActivity()]);
    } catch (err) {
      setHistoryError(describeApiError(err));
    } finally {
      setWorking(false);
    }
  };

  const reassign = async () => {
    if (!openEpisode) return;
    if (!nextAmbulance && !nextHospital) {
      setReassignError('Choose a new ambulance, a new hospital, or both.');
      return;
    }
    setWorking(true);
    setReassignError(null);
    setReassignNotice(null);
    try {
      const response = await api.patch<{ assignment: AssignmentResult; message: string }>(
        `/assignments/${openEpisode.assignmentId}/reassign`,
        {
          ...(nextAmbulance ? { ambulanceId: nextAmbulance } : {}),
          ...(nextHospital ? { hospitalId: nextHospital } : {}),
        },
      );
      setReassignNotice(`${response.data.message} New ETA ${response.data.assignment.ambulance.etaMinutes} min.`);
      setNextAmbulance('');
      setNextHospital('');
      await Promise.all([loadCases(), loadHistory(selectedId), loadActivity()]);
    } catch (err) {
      setReassignError(describeApiError(err));
    } finally {
      setWorking(false);
    }
  };

  return (
    <AppShell
      title="Case management"
      subtitle="Clinical outcomes, reopening, reassignment and the full case timeline"
      onRefresh={() => {
        void loadCases();
        void loadActivity();
        if (selectedId) void loadHistory(selectedId);
      }}
    >
      <Link
        to="/dispatcher"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to command center
      </Link>

      <PageHeader
        eyebrow="Case lifecycle"
        title="Every case, from call to outcome"
        description="Closing a case records its clinical outcome. Closed cases can be reopened into the queue, and open cases can be reassigned without losing their history."
        action={
          <button
            type="button"
            className="btn-secondary !px-4 !py-2"
            onClick={() => {
              void loadCases();
              void loadActivity();
              if (selectedId) void loadHistory(selectedId);
            }}
          >
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {error ? (
        <div className="mb-4 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[0.9fr_1.6fr]">
        <Card>
          <CardHeader
            title="Cases"
            subtitle="Newest first, all statuses"
            icon={Search}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                {cases.length}
              </span>
            }
          />
          {cases.length === 0 ? (
            <EmptyState
              title="No cases yet"
              description="Register an emergency to start a case and build its timeline."
            />
          ) : (
            <ul className="max-h-[620px] divide-y divide-ink-200/60 overflow-y-auto scroll-slim">
              {cases.map((item) => {
                const active = item.requestId === selectedId;
                return (
                  <li key={item.requestId}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.requestId)}
                      aria-pressed={active}
                      className={`flex w-full items-center gap-2 px-4 py-2.5 text-left transition ${
                        active ? 'bg-brand-50' : 'hover:bg-ink-100/40'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-semibold text-ink-900">
                          {item.requestId} · {item.patient.name}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-500">
                          <SeverityBadge severity={item.severity} />
                          <RequestStatusChip status={item.status} />
                          {item.outcome ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-700">
                              {OUTCOME_LABEL[item.outcome]}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          {loadingHistory ? (
            <Card>
              <div className="flex items-center gap-2 px-5 py-6 text-[12px] text-ink-500">
                <Loader2 size={15} className="animate-spin" /> Loading case history…
              </div>
            </Card>
          ) : null}

          {historyError ? (
            <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {historyError}
            </div>
          ) : null}

          {history ? (
            <>
              <Card>
                <CardHeader
                  title={`${history.request.requestId} · ${history.request.patient.name}`}
                  subtitle={`Raised by ${history.request.raisedBy} · ${history.request.location.label}`}
                  icon={History}
                  action={<RequestStatusChip status={history.request.status} />}
                />
                <div className="card-pad grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-ink-200/70 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                      Outcome
                    </p>
                    <p className="mt-1 text-[12.5px] font-semibold text-ink-900">
                      {history.request.outcome
                        ? OUTCOME_LABEL[history.request.outcome]
                        : 'Not recorded yet'}
                    </p>
                    {history.request.outcomeNotes ? (
                      <p className="mt-1 text-[10.5px] text-ink-500">
                        {history.request.outcomeNotes}
                      </p>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-ink-200/70 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                      Reopened
                    </p>
                    <p className="mt-1 text-[12.5px] font-semibold text-ink-900">
                      {history.request.reopenedCount} time
                      {history.request.reopenedCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-ink-200/70 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                      Assignments
                    </p>
                    <p className="mt-1 text-[12.5px] font-semibold text-ink-900">
                      {history.assignments.length} episode
                      {history.assignments.length === 1 ? '' : 's'}
                    </p>
                  </div>
                </div>

                {history.request.status === 'CLOSED' ? (
                  <div className="border-t border-ink-200/60 px-5 py-4">
                    <p className="text-[11.5px] font-semibold text-ink-800">
                      Reopen this case
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-500">
                      The case returns to the ranked queue for a fresh assignment. The
                      recorded outcome stays in the timeline.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input
                        className="input max-w-[320px] !py-1.5"
                        aria-label="Reopen reason"
                        placeholder="Reason (optional)"
                        maxLength={300}
                        value={reopenReason}
                        onChange={(event) => setReopenReason(event.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1.5"
                        onClick={() => void reopen()}
                        disabled={working}
                      >
                        <RotateCcw size={14} /> Reopen case
                      </button>
                    </div>
                    {reopenNotice ? (
                      <p className="mt-2 text-[11.5px] font-medium text-emerald-700">
                        {reopenNotice}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </Card>

              {openEpisode ? (
                <Card>
                  <CardHeader
                    title="Reassign this case"
                    subtitle={`Currently ${openEpisode.ambulanceRegNo} → ${openEpisode.hospitalName}`}
                    icon={AmbulanceIcon}
                    action={
                      <button
                        type="button"
                        className="text-[11px] font-semibold text-brand-600 hover:text-brand-700"
                        onClick={() => void loadReassignOptions(history.request.requestId)}
                      >
                        Load options
                      </button>
                    }
                  />
                  <div className="card-pad space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="nextAmbulance" className="label">
                          New ambulance
                        </label>
                        <select
                          id="nextAmbulance"
                          className="input"
                          value={nextAmbulance}
                          onChange={(event) => setNextAmbulance(event.target.value)}
                        >
                          <option value="">Keep {openEpisode.ambulanceRegNo}</option>
                          {(ambulanceData?.ambulances ?? [])
                            .filter((row) => row.ambulanceId !== openEpisode.ambulanceId)
                            .map((row) => (
                              <option key={row.ambulanceId} value={row.ambulanceId}>
                                {row.regNo} · {row.etaMinutes} min ({row.routing.source})
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="nextHospital" className="label">
                          New hospital
                        </label>
                        <select
                          id="nextHospital"
                          className="input"
                          value={nextHospital}
                          onChange={(event) => setNextHospital(event.target.value)}
                        >
                          <option value="">Keep {openEpisode.hospitalName}</option>
                          {(hospitalData?.hospitals ?? [])
                            .filter((row) => row.hospitalId !== openEpisode.hospitalId)
                            .map((row) => (
                              <option key={row.hospitalId} value={row.hospitalId}>
                                {row.name} · {row.score}/100 · {row.freeBeds} beds
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                    {reassignError ? (
                      <p className="text-[11.5px] text-red-700">{reassignError}</p>
                    ) : null}
                    {reassignNotice ? (
                      <p className="text-[11.5px] font-medium text-emerald-700">
                        {reassignNotice}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1.5"
                        onClick={() => void reassign()}
                        disabled={working}
                      >
                        <AmbulanceIcon size={14} /> Reassign case
                      </button>
                      <p className="text-[10.5px] text-ink-400">
                        The old ambulance and bed are released in the same transaction
                        that reserves the replacements.
                      </p>
                    </div>
                  </div>
                </Card>
              ) : null}

              <Card>
                <CardHeader
                  title="Status history"
                  subtitle="Append-only timeline for this case"
                  icon={CheckCircle2}
                />
                {history.events.length === 0 ? (
                  <EmptyState title="No events" description="Events appear as the case moves." />
                ) : (
                  <ol className="px-5 py-4">
                    {history.events.map((event, index) => (
                      <li key={event.eventId} className="relative flex gap-3 pb-4 last:pb-0">
                        {index < history.events.length - 1 ? (
                          <span className="absolute left-[7px] top-4 h-full w-px bg-ink-200" />
                        ) : null}
                        <span className="relative mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-brand-500 bg-white" />
                        <div className="min-w-0">
                          <p className="text-[11.5px] font-semibold text-ink-900">
                            {EVENT_LABEL[event.type] ?? event.type} · {event.status}
                          </p>
                          <p className="mt-0.5 text-[11px] text-ink-600">{event.message}</p>
                          <p className="mt-0.5 text-[10px] text-ink-400">
                            {event.actorName} ·{' '}
                            {new Date(event.createdAt).toLocaleString('en-IN', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Assignment episodes"
                  subtitle="Including replaced and closed assignments"
                  icon={Building2}
                />
                <ul className="divide-y divide-ink-200/60">
                  {history.assignments.map((row) => (
                    <li key={row.assignmentId} className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11.5px] font-semibold text-ink-900">
                          {row.ambulanceRegNo} → {row.hospitalName}
                        </span>
                        <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[9.5px] font-bold text-ink-600">
                          {row.closedReason ?? 'OPEN'}
                        </span>
                        <span className="ml-auto text-[10.5px] text-ink-400">
                          {row.distanceKm.toFixed(2)} km · {row.readinessScore}/100
                        </span>
                      </div>
                      <p className="mt-1 text-[10.5px] text-ink-500">
                        {new Date(row.assignedAt).toLocaleString('en-IN')}
                        {row.closedAt
                          ? ` → closed ${new Date(row.closedAt).toLocaleString('en-IN')}`
                          : ''}
                        {row.outcome ? ` · ${OUTCOME_LABEL[row.outcome]}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          ) : null}

          <Card>
            <CardHeader
              title="Case activity audit"
              subtitle="Newest events across every case"
              icon={Activity}
            />
            {activity.length === 0 ? (
              <EmptyState title="No activity yet" description="Case events will appear here." />
            ) : (
              <ul className="max-h-[320px] divide-y divide-ink-200/60 overflow-y-auto scroll-slim">
                {activity.map((event) => (
                  <li key={event.eventId} className="px-5 py-2.5">
                    <p className="text-[11.5px] text-ink-800">
                      <span className="font-semibold">{event.requestId}</span> ·{' '}
                      {event.message}
                    </p>
                    <p className="mt-0.5 text-[10px] text-ink-400">
                      {event.actorName} · {new Date(event.createdAt).toLocaleString('en-IN')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {selected && !history && !loadingHistory && !historyError ? (
            <Card>
              <div className="px-5 py-6 text-[12px] text-ink-500">
                Select a case to see its history.
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </AppShell>
  );
}
