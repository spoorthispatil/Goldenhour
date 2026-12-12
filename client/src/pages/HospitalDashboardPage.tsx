import { useEffect, useState } from 'react';
import {
  BedDouble,
  BellRing,
  Building2,
  CheckCircle2,
  Droplets,
  Info,
  Mail,
  MapPin,
  Pill,
  Save,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import {
  BloodInventory,
  IncomingPatients,
  MedicineInventory,
  WaitingCalls,
} from '../components/dashboard/HospitalPanels';
import { Card, CardHeader, ErrorState, LoadingBlock, ProgressBar } from '../components/ui/Card';
import { LiveBadge } from '../components/ui/Badges';
import { StatCard } from '../components/ui/StatCard';
import { usePolledResource } from '../lib/usePolledResource';
import { api, describeApiError } from '../lib/api';
import type { HospitalDashboardData } from '../lib/types';

export function HospitalDashboardPage() {
  const { data, error, loading, lastUpdated, refresh } =
    usePolledResource<HospitalDashboardData>('/dashboard/hospital', 5000);

  const occupied = data ? data.hospital.totalBeds - data.hospital.freeBeds : 0;
  const occupancy = data
    ? Math.round((occupied / Math.max(1, data.hospital.totalBeds)) * 100)
    : 0;
  const awaitingAcceptance = data
    ? data.incoming.filter((patient) => patient.hospitalDecision === 'PENDING').length
    : 0;

  return (
    <AppShell
      title={data ? data.hospital.name : 'Hospital dashboard'}
      subtitle="Incoming patients, bed capacity and emergency stock"
      onRefresh={refresh}
    >
      {loading && !data ? (
        <Card>
          <LoadingBlock label="Loading hospital overview" />
        </Card>
      ) : null}

      {error && !data ? <Card><ErrorState message={error} onRetry={refresh} /></Card> : null}

      {data ? (
        <div className="space-y-5">
          <PageHeader
            eyebrow="Hospital view"
            title={data.hospital.name}
            description={`${data.hospital.area} - calls waiting for dispatch appear first; offers addressed to this hospital need your accept or decline.`}
            action={
              <div className="flex flex-wrap items-end justify-end gap-3">
                <Link
                  to="/hospital/resources"
                  className="btn-secondary !px-4 !py-2"
                >
                  <SlidersHorizontal size={15} /> Edit beds & stock
                </Link>
                <div className="flex flex-col items-end gap-1.5">
                <LiveBadge polling={Boolean(data)} />
                <p className="text-[11px] text-ink-400">
                  Last sync{' '}
                  {lastUpdated
                    ? lastUpdated.toLocaleTimeString('en-IN', { hour12: true })
                    : '-'}
                </p>
                </div>
              </div>
            }
          />

          {error ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] text-amber-800">
              Showing the last successful sync. Newest attempt failed: {error}
            </div>
          ) : null}

          {awaitingAcceptance > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12.5px] text-red-800">
              <BellRing size={15} className="shrink-0 text-critical" />
              <span className="flex-1 font-semibold">
                {awaitingAcceptance} emergency {awaitingAcceptance === 1 ? 'offer is' : 'offers are'} waiting for your hospital to accept or decline.
              </span>
              <a
                href="#incoming"
                className="rounded-lg bg-critical px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
              >
                Review now
              </a>
            </div>
          ) : null}

          {data.waiting.length > 0 ? (
            <Card>
              <CardHeader
                title="Calls waiting for dispatch"
                subtitle="New patient calls appear here immediately; the dispatcher offers one to your hospital for acceptance"
                icon={BellRing}
                action={
                  <span className="rounded-md bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">
                    {data.waiting.length} in queue
                  </span>
                }
              />
              <WaitingCalls waiting={data.waiting} />
            </Card>
          ) : null}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard
              label="Total beds"
              value={data.hospital.totalBeds}
              hint="Licensed emergency capacity"
              icon={BedDouble}
              tone="neutral"
            />
            <StatCard
              label="Free beds"
              value={data.hospital.freeBeds}
              hint="Eligible for the next match"
              icon={BedDouble}
              tone="success"
            />
            <StatCard
              label="Occupied beds"
              value={occupied}
              hint={`${occupancy}% occupancy`}
              icon={Users}
              tone="warning"
            />
            <StatCard
              label="Incoming patients"
              value={data.incoming.length}
              hint={`${awaitingAcceptance} awaiting acceptance`}
              icon={BellRing}
              tone="critical"
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
            <Card>
              <CardHeader
                title="Bed availability"
                subtitle="Free beds decide whether this hospital is eligible at all"
                icon={BedDouble}
              />
              <div className="card-pad">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="text-[34px] font-bold leading-none text-ink-900">
                      {data.hospital.freeBeds}
                      <span className="ml-1.5 text-[14px] font-medium text-ink-400">
                        free of {data.hospital.totalBeds}
                      </span>
                    </p>
                    <p className="mt-1.5 text-[12px] text-ink-500">
                      {occupied} beds currently occupied by admitted patients.
                    </p>
                  </div>
                  <span
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold ${
                      occupancy >= 90
                        ? 'bg-red-50 text-critical'
                        : occupancy >= 70
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {occupancy}% full
                  </span>
                </div>
                <ProgressBar
                  value={occupancy}
                  tone={occupancy >= 90 ? 'danger' : occupancy >= 70 ? 'warning' : 'success'}
                  className="mt-4 h-2"
                />
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {[
                    { label: 'Total', value: data.hospital.totalBeds },
                    { label: 'Occupied', value: occupied },
                    { label: 'Free', value: data.hospital.freeBeds },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-ink-200/70 bg-canvas/70 py-2"
                    >
                      <p className="text-[16px] font-bold tabular-nums text-ink-900">
                        {item.value}
                      </p>
                      <p className="text-[10.5px] uppercase tracking-[0.08em] text-ink-400">
                        {item.label}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex items-start gap-2 rounded-xl bg-ink-100/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-600">
                  <SlidersHorizontal size={13} className="mt-0.5 shrink-0 text-ink-400" />
                  These figures are read from PostgreSQL. Hospital staff can update them
                  in Beds & resources; dispatcher matching uses the new values
                  immediately.
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Blood inventory"
                subtitle="Units by group; red cards are below the safety minimum"
                icon={Droplets}
              />
              <BloodInventory stock={data.bloodStock} />
              <div className="flex items-start gap-2 border-t border-ink-200/60 px-5 py-3 text-[11.5px] text-ink-500">
                <Info size={13} className="mt-0.5 shrink-0 text-ink-400" />
                Blood group availability contributes 40 of the 100 readiness points.
              </div>
            </Card>
          </div>

          <div id="incoming">
          <Card>
            <CardHeader
              title="Incoming patients"
              subtitle="Only patients offered to this hospital - accept or decline each offer here"
              icon={BellRing}
              action={
                <span className="rounded-md bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700">
                  {data.incoming.length} en route
                </span>
              }
            />
            <IncomingPatients incoming={data.incoming} onChanged={refresh} />
          </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
            <Card>
              <CardHeader
                title="Medicine stock"
                subtitle="Critical medicines tracked for readiness"
                icon={Pill}
              />
              <MedicineInventory stock={data.medicineStock} />
            </Card>

            <Card>
              <CardHeader
                title="Hospital profile"
                subtitle="Coordinates are used by the nearest-ambulance and nearness score"
                icon={Building2}
              />
              <dl className="card-pad grid grid-cols-2 gap-4 text-[12.5px]">
                <div>
                  <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                    Hospital ID
                  </dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    {data.hospital.hospitalId}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                    Area
                  </dt>
                  <dd className="mt-1 font-semibold text-ink-900">{data.hospital.area}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                    Location
                  </dt>
                  <dd className="mt-1 flex items-center gap-1.5 font-semibold text-ink-900">
                    <MapPin size={12} className="text-ink-400" />
                    {data.hospital.lat.toFixed(4)}, {data.hospital.lon.toFixed(4)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                    Network
                  </dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    GoldenHour demo network
                  </dd>
                </div>
              </dl>
              <div className="mx-5 mb-5 rounded-xl border border-brand-200/70 bg-brand-50/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-brand-800">
                Hospital staff only ever see their own hospital. Cross-hospital data
                isolation is covered by the automated API tests.
              </div>
            </Card>
          </div>

          <HospitalAlertSettings />
        </div>
      ) : null}
    </AppShell>
  );
}

interface AlertDelivery {
  alertId: string;
  requestId: string;
  assignmentId: string;
  channel: 'EMAIL' | 'SMS' | 'PUSH' | 'VOICE';
  kind: 'ALERT' | 'REMINDER' | 'RESEND';
  destination: string | null;
  provider: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  detail: string | null;
  attempt: number;
  createdAt: string;
}

type AlertSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

interface AlertSettings {
  alertEmail: string | null;
  alertPhone: string | null;
  alertEmailMinSeverity: AlertSeverity;
  alertSmsMinSeverity: AlertSeverity;
  alertVoiceEnabled: boolean;
  alertQuietStart: number | null;
  alertQuietEnd: number | null;
  staffEmailCount: number;
  staffPhoneCount: number;
  emailFallback: 'hospital' | 'staff-emails';
  phoneFallback: 'hospital' | 'staff-phones' | 'none';
  providers: { emailConfigured: boolean; smsConfigured: boolean; voiceConfigured: boolean };
  summary: {
    windowHours: number;
    attempts: number;
    sent: number;
    skipped: number;
    failed: number;
    successRate: number | null;
  };
  deliveries: AlertDelivery[];
  total: number;
}

const SEVERITY_CHOICES: { value: AlertSeverity; label: string }[] = [
  { value: 'CRITICAL', label: 'Critical only' },
  { value: 'HIGH', label: 'High and critical' },
  { value: 'MEDIUM', label: 'Medium and above' },
  { value: 'LOW', label: 'Every offer' },
];

/** Where real incoming-patient alerts are delivered, how they escalate, and
 *  whether this server actually has the provider keys to send them. */
function HospitalAlertSettings() {
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [emailMin, setEmailMin] = useState<AlertSeverity>('LOW');
  const [smsMin, setSmsMin] = useState<AlertSeverity>('HIGH');
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('');
  const [quietEnd, setQuietEnd] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState('');
  const [showAll, setShowAll] = useState(false);

  const hydrate = (next: AlertSettings) => {
    setSettings(next);
    setEmail(next.alertEmail ?? '');
    setPhone(next.alertPhone ?? '');
    setEmailMin(next.alertEmailMinSeverity);
    setSmsMin(next.alertSmsMinSeverity);
    setVoiceEnabled(next.alertVoiceEnabled);
    setQuietStart(next.alertQuietStart === null ? '' : String(next.alertQuietStart));
    setQuietEnd(next.alertQuietEnd === null ? '' : String(next.alertQuietEnd));
  };

  const load = async (take = 8) => {
    const response = await api.get<AlertSettings>('/hospital/alerts', {
      params: { take },
    });
    hydrate(response.data);
  };

  useEffect(() => {
    void (async () => {
      try {
        await load();
      } catch (err) {
        setError(describeApiError(err));
      }
    })();
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const response = await api.patch<{ message: string }>('/hospital/alerts', {
        alertEmail: email.trim(),
        alertPhone: phone.trim(),
        alertEmailMinSeverity: emailMin,
        alertSmsMinSeverity: smsMin,
        alertVoiceEnabled: voiceEnabled,
        alertQuietStart: quietStart === '' ? null : Number(quietStart),
        alertQuietEnd: quietEnd === '' ? null : Number(quietEnd),
      });
      setMessage(response.data.message);
      await load(showAll ? 50 : 8);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const resend = async (assignmentId: string) => {
    setResending(assignmentId);
    setMessage(null);
    setError(null);
    try {
      const response = await api.post<{ message: string }>(
        `/hospital/alerts/${assignmentId}/resend`,
      );
      setMessage(response.data.message);
      await load(showAll ? 50 : 8);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setResending('');
    }
  };

  return (
    <Card>
      <CardHeader
        title="Emergency alerts"
        subtitle="Where real dispatch alerts are sent, in addition to the in-app card"
        icon={Mail}
      />
      <div className="card-pad space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="alertEmail" className="label">
              Alert email
            </label>
            <input
              id="alertEmail"
              className="input"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="emergency@hospital.org"
            />
          </div>
          <div>
            <label htmlFor="alertPhone" className="label">
              Alert phone (SMS / voice, with country code)
            </label>
            <input
              id="alertPhone"
              className="input"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+919845012345"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="alertEmailMin" className="label">
              Email every offer from
            </label>
            <select
              id="alertEmailMin"
              className="input"
              value={emailMin}
              onChange={(event) => setEmailMin(event.target.value as AlertSeverity)}
            >
              {SEVERITY_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="alertSmsMin" className="label">
              SMS every offer from
            </label>
            <select
              id="alertSmsMin"
              className="input"
              value={smsMin}
              onChange={(event) => setSmsMin(event.target.value as AlertSeverity)}
            >
              {SEVERITY_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="quietStart" className="label">
              Quiet hours start (IST)
            </label>
            <input
              id="quietStart"
              className="input"
              inputMode="numeric"
              value={quietStart}
              onChange={(event) => setQuietStart(event.target.value)}
              placeholder="22"
            />
          </div>
          <div>
            <label htmlFor="quietEnd" className="label">
              Quiet hours end (IST)
            </label>
            <input
              id="quietEnd"
              className="input"
              inputMode="numeric"
              value={quietEnd}
              onChange={(event) => setQuietEnd(event.target.value)}
              placeholder="7"
            />
          </div>
          <label className="flex items-start gap-2 self-end pb-2 text-[11.5px] text-ink-600">
            <input
              type="checkbox"
              checked={voiceEnabled}
              onChange={(event) => setVoiceEnabled(event.target.checked)}
              className="mt-0.5"
            />
            <span>
              Call the alert phone for <strong>CRITICAL</strong> offers
            </span>
          </label>
        </div>
        <p className="text-[10.5px] text-ink-400">
          Inside quiet hours SMS is held back for everything except CRITICAL offers;
          email and voice calls still go out. Every offer also has an acceptance
          deadline, after which the ambulance and bed are released.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`rounded px-2 py-1 font-semibold ${
              settings?.providers.emailConfigured
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-700'
            }`}
          >
            Email provider{' '}
            {settings?.providers.emailConfigured
              ? 'configured'
              : 'not configured (RESEND_API_KEY)'}
          </span>
          <span
            className={`rounded px-2 py-1 font-semibold ${
              settings?.providers.smsConfigured
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-700'
            }`}
          >
            SMS provider{' '}
            {settings?.providers.smsConfigured ? 'configured' : 'not configured (TWILIO_*)'}
          </span>
          <span
            className={`rounded px-2 py-1 font-semibold ${
              settings?.providers.voiceConfigured && voiceEnabled
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-ink-100 text-ink-500'
            }`}
          >
            Voice{' '}
            {!voiceEnabled
              ? 'off'
              : settings?.providers.voiceConfigured
                ? 'configured'
                : 'not configured (TWILIO_*)'}
          </span>
        </div>

        {settings ? (
          <div className="rounded-xl border border-ink-200/70 bg-canvas/40 px-3 py-2 text-[11px] text-ink-600">
            <span className="font-semibold text-ink-800">
              Last {settings.summary.windowHours}h:
            </span>{' '}
            {settings.summary.attempts === 0
              ? 'no alert attempts yet.'
              : `${settings.summary.sent} sent, ${settings.summary.skipped} skipped, ${settings.summary.failed} failed (${settings.summary.successRate ?? 0}% delivered).`}
            {!settings.alertEmail || settings.phoneFallback !== 'hospital' ? (
              <span className="text-ink-500">
                {' '}
                Fallback: {settings.staffEmailCount} staff email
                {settings.staffEmailCount === 1 ? '' : 's'}, {settings.staffPhoneCount} staff
                phone{settings.staffPhoneCount === 1 ? '' : 's'}.
              </span>
            ) : null}
          </div>
        ) : null}

        {message ? (
          <p className="flex items-center gap-1.5 text-[11.5px] text-emerald-700">
            <CheckCircle2 size={13} /> {message}
          </p>
        ) : null}
        {error ? <p className="text-[11.5px] text-red-600">{error}</p> : null}

        <button
          type="button"
          className="btn-secondary !px-4 !py-2"
          onClick={() => void save()}
          disabled={saving}
        >
          <Save size={14} /> {saving ? 'Saving…' : 'Save alert settings'}
        </button>

        <div className="border-t border-ink-200/60 pt-3">
          <div className="flex items-center justify-between">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
              Recent dispatches
            </p>
            {settings && settings.total > settings.deliveries.length ? (
              <button
                type="button"
                className="text-[10.5px] font-semibold text-brand-600 hover:underline"
                onClick={() => {
                  const next = !showAll;
                  setShowAll(next);
                  void load(next ? 50 : 8).catch((err: unknown) =>
                    setError(describeApiError(err)),
                  );
                }}
              >
                {showAll ? 'Show fewer' : `Show all ${settings.total}`}
              </button>
            ) : null}
          </div>
          {settings && settings.deliveries.length === 0 ? (
            <p className="mt-1.5 text-[11.5px] text-ink-500">
              No alert attempts recorded yet. Every dispatch writes one row here per
              channel.
            </p>
          ) : null}
          <ul className="mt-1.5 space-y-1.5">
            {(settings?.deliveries ?? []).map((delivery) => (
              <li
                key={delivery.alertId}
                className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-600"
              >
                <span
                  className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                    delivery.status === 'SENT'
                      ? 'bg-emerald-50 text-emerald-700'
                      : delivery.status === 'FAILED'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {delivery.status}
                </span>
                {delivery.kind !== 'ALERT' ? (
                  <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-ink-500">
                    {delivery.kind.toLowerCase()}
                  </span>
                ) : null}
                <span className="font-semibold text-ink-900">{delivery.requestId}</span>
                <span>
                  {delivery.channel} {delivery.destination ?? ''}
                  {delivery.attempt > 1 ? ` · try ${delivery.attempt}` : ''}
                </span>
                <span className="text-ink-400">
                  {delivery.detail ?? delivery.provider} ·{' '}
                  {new Date(delivery.createdAt).toLocaleString('en-IN', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
                <button
                  type="button"
                  className="ml-auto rounded border border-ink-200 px-2 py-0.5 text-[10px] font-semibold text-brand-600 transition hover:border-brand-300 hover:bg-brand-50 disabled:opacity-60"
                  onClick={() => void resend(delivery.assignmentId)}
                  disabled={resending === delivery.assignmentId}
                  title="Send this offer again on every configured channel"
                >
                  {resending === delivery.assignmentId ? 'Sending…' : 'Resend'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
