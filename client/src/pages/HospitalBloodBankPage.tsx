import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Droplets,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock } from '../components/ui/Card';
import { DeviceLocationButton } from '../components/ui/DeviceLocationButton';
import { api, describeApiError } from '../lib/api';
import { useDeviceLocation } from '../lib/useDeviceLocation';
import type {
  BloodBankDirectory,
  BloodBankSmsResponse,
  BloodGroup,
  BloodRequestStatus,
  CampaignDeliverySummary,
  HospitalBloodRequest,
  NotificationChannel,
} from '../lib/types';
import { usePolledResource } from '../lib/usePolledResource';

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const CHANNEL_OPTIONS: { key: NotificationChannel; label: string }[] = [
  { key: 'EMAIL', label: 'Email' },
  { key: 'SMS', label: 'SMS' },
  { key: 'PUSH', label: 'Push' },
];

function DeliveryStats({ delivery }: { delivery: CampaignDeliverySummary }) {
  return (
    <div className="rounded-xl border border-ink-200 bg-ink-50/60 px-3.5 py-3 text-[11.5px] text-ink-600">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1 font-semibold text-ink-800">
          <Users size={12} /> {delivery.recipients} recipient(s)
        </span>
        <span className="text-emerald-700">{delivery.sent} sent</span>
        <span className="text-ink-500">{delivery.skipped} skipped</span>
        <span className={delivery.failed ? 'text-red-700' : 'text-ink-500'}>
          {delivery.failed} failed
        </span>
      </div>
      {Object.keys(delivery.skippedReasons).length > 0 ? (
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-400">
          Skipped:{' '}
          {Object.entries(delivery.skippedReasons)
            .map(([reason, count]) => `${reason.toLowerCase().replaceAll('_', ' ')} (${count})`)
            .join(', ')}
        </p>
      ) : null}
    </div>
  );
}

export function HospitalBloodBankPage() {
  const {
    data: directory,
    error: directoryError,
    loading: directoryLoading,
    refresh: refreshBanks,
  } = usePolledResource<BloodBankDirectory>('/hospital/blood/banks', 30000);
  const {
    data: requestsData,
    error: requestsError,
    loading: requestsLoading,
    refresh: refreshRequests,
  } = usePolledResource<{ requests: HospitalBloodRequest[]; count: number }>(
    '/hospital/blood/requests',
    15000,
  );

  // Shortage alert form.
  const [alertGroup, setAlertGroup] = useState<BloodGroup>('O-');
  const [alertUnits, setAlertUnits] = useState('1');
  const [alertNote, setAlertNote] = useState('');
  const [channels, setChannels] = useState<NotificationChannel[]>(['EMAIL', 'SMS', 'PUSH']);
  const [publishing, setPublishing] = useState(false);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<CampaignDeliverySummary | null>(null);
  const [closing, setClosing] = useState<string | null>(null);

  // New blood bank form.
  const [bankName, setBankName] = useState('');
  const [bankPhone, setBankPhone] = useState('');
  const [bankAddress, setBankAddress] = useState('');
  const [bankCity, setBankCity] = useState('');
  const [bankLat, setBankLat] = useState('');
  const [bankLon, setBankLon] = useState('');
  const [bankNotes, setBankNotes] = useState('');
  const [savingBank, setSavingBank] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);
  const [bankMessage, setBankMessage] = useState<string | null>(null);
  const bankLocation = useDeviceLocation((lat, lon) => {
    setBankLat(lat);
    setBankLon(lon);
  }, { auto: true });

  // Per-bank SMS request.
  const [smsFor, setSmsFor] = useState<string | null>(null);
  const [smsGroup, setSmsGroup] = useState<BloodGroup>('O-');
  const [smsUnits, setSmsUnits] = useState('1');
  const [smsNote, setSmsNote] = useState('');
  const [smsBusy, setSmsBusy] = useState<string | null>(null);
  const [smsResult, setSmsResult] = useState<Record<string, BloodBankSmsResponse>>({});
  const [smsError, setSmsError] = useState<string | null>(null);

  const toggleChannel = (channel: NotificationChannel) => {
    setChannels((current) =>
      current.includes(channel)
        ? current.filter((entry) => entry !== channel)
        : [...current, channel],
    );
  };

  const publishAlert = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPublishing(true);
    setAlertError(null);
    setAlertMessage(null);
    setDelivery(null);
    try {
      const response = await api.post<{
        message: string;
        delivery: CampaignDeliverySummary;
      }>('/hospital/blood/requests', {
        bloodGroup: alertGroup,
        unitsNeeded: Number(alertUnits),
        note: alertNote.trim(),
        channels,
      });
      setAlertMessage(response.data.message);
      setDelivery(response.data.delivery);
      setAlertNote('');
      refreshRequests();
    } catch (err) {
      setAlertError(describeApiError(err));
    } finally {
      setPublishing(false);
    }
  };

  const closeRequest = async (bloodRequestId: string) => {
    setClosing(bloodRequestId);
    setAlertError(null);
    try {
      await api.patch(`/hospital/blood/requests/${bloodRequestId}`, { action: 'CLOSE' });
      refreshRequests();
    } catch (err) {
      setAlertError(describeApiError(err));
    } finally {
      setClosing(null);
    }
  };

  const addBank = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingBank(true);
    setBankError(null);
    setBankMessage(null);
    try {
      const response = await api.post<{ message: string }>('/hospital/blood/banks', {
        name: bankName.trim(),
        phone: bankPhone.trim(),
        address: bankAddress.trim(),
        city: bankCity.trim(),
        lat: Number(bankLat),
        lon: Number(bankLon),
        notes: bankNotes.trim(),
      });
      setBankMessage(response.data.message);
      setBankName('');
      setBankPhone('');
      setBankAddress('');
      setBankCity('');
      setBankNotes('');
      refreshBanks();
    } catch (err) {
      setBankError(describeApiError(err));
    } finally {
      setSavingBank(false);
    }
  };

  const removeBank = async (bloodBankId: string, name: string) => {
    setBankError(null);
    setBankMessage(null);
    try {
      await api.delete(`/hospital/blood/banks/${bloodBankId}`);
      setBankMessage(`${name} removed from the directory.`);
      refreshBanks();
    } catch (err) {
      setBankError(describeApiError(err));
    }
  };

  const sendSms = async (bloodBankId: string) => {
    setSmsBusy(bloodBankId);
    setSmsError(null);
    try {
      const response = await api.post<BloodBankSmsResponse>(
        `/hospital/blood/banks/${bloodBankId}/sms`,
        {
          bloodGroup: smsGroup,
          unitsNeeded: Number(smsUnits),
          note: smsNote.trim(),
        },
      );
      setSmsResult((current) => ({ ...current, [bloodBankId]: response.data }));
      setSmsFor(null);
      setSmsNote('');
    } catch (err) {
      setSmsError(describeApiError(err));
    } finally {
      setSmsBusy(null);
    }
  };

  const requests = requestsData?.requests ?? [];
  const openRequests = requests.filter((request) => request.status === 'OPEN');
  const closedRequests = requests.filter((request) => request.status === 'CLOSED');

  const statusTone = (status: BloodRequestStatus) =>
    status === 'OPEN' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700';

  return (
    <AppShell
      title="Blood bank & shortage"
      subtitle="Call nearby blood banks, text them from here, and alert every registered patient"
      onRefresh={() => {
        refreshBanks();
        refreshRequests();
      }}
    >
      <PageHeader
        eyebrow="Blood support"
        title="When blood runs short"
        description="Blood banks are listed nearest-first from your hospital. Send an SMS from the portal or call the number directly. A shortage alert reaches every registered patient, whatever their blood group, and donors reply that they are on the way."
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_1.1fr]">
        <Card>
          <CardHeader
            title="Alert all registered patients"
            subtitle="Select the blood type you need; every patient is notified"
            icon={Bell}
          />
          <form className="card-pad space-y-3" onSubmit={(event) => void publishAlert(event)}>
            <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
              <div>
                <label htmlFor="shortageGroup" className="label">
                  Blood type needed
                </label>
                <select
                  id="shortageGroup"
                  className="input"
                  value={alertGroup}
                  onChange={(event) => setAlertGroup(event.target.value as BloodGroup)}
                >
                  {BLOOD_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="shortageUnits" className="label">
                  Units
                </label>
                <input
                  id="shortageUnits"
                  type="number"
                  min={1}
                  max={50}
                  className="input"
                  value={alertUnits}
                  onChange={(event) => setAlertUnits(event.target.value)}
                />
              </div>
            </div>

            <div>
              <label htmlFor="shortageNote" className="label">
                Note for donors <span className="text-ink-400">(optional)</span>
              </label>
              <textarea
                id="shortageNote"
                className="input min-h-[72px]"
                maxLength={300}
                value={alertNote}
                onChange={(event) => setAlertNote(event.target.value)}
                placeholder="Surgery at 6 pm. Report to the blood bank counter on the ground floor."
              />
            </div>

            <div>
              <span className="label">Delivery channels</span>
              <div className="grid grid-cols-3 gap-2">
                {CHANNEL_OPTIONS.map(({ key, label }) => {
                  const selected = channels.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleChannel(key)}
                      className={`rounded-xl border px-2 py-2 text-[11.5px] font-semibold transition ${
                        selected
                          ? 'border-brand-500 bg-brand-50 text-brand-700'
                          : 'border-ink-200 bg-white text-ink-500 hover:border-brand-300'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10.5px] text-ink-400">
                The in-app feed always shows the alert. A channel without a configured provider is
                recorded as skipped, never silently dropped.
              </p>
            </div>

            {alertError ? (
              <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {alertError}
              </div>
            ) : null}
            {alertMessage ? (
              <div className="space-y-2">
                <div className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800">
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {alertMessage}
                </div>
                {delivery ? <DeliveryStats delivery={delivery} /> : null}
              </div>
            ) : null}

            <button type="submit" className="btn-primary w-full" disabled={publishing || channels.length === 0}>
              {publishing ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Alerting patients…
                </>
              ) : (
                <>
                  <Send size={15} /> Alert every patient
                </>
              )}
            </button>
          </form>
        </Card>

        <Card>
          <CardHeader
            title="Donor replies"
            subtitle="Patients who told the hospital they are on their way"
            icon={Droplets}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                {openRequests.length} open
              </span>
            }
          />
          <div className="card-pad space-y-3">
            {requestsLoading && !requestsData ? (
              <LoadingBlock label="Loading blood requests" />
            ) : null}
            {requestsError && !requestsData ? (
              <ErrorState message={requestsError} onRetry={refreshRequests} />
            ) : null}
            {requestsData && requests.length === 0 ? (
              <EmptyState
                title="No shortage alerts yet"
                description="Publish an alert above; every registered patient is notified and their replies appear here."
              />
            ) : null}

            {[...openRequests, ...closedRequests].map((request) => (
              <div
                key={request.bloodRequestId}
                className="rounded-xl border border-ink-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-red-50 text-[12px] font-bold text-critical">
                      {request.bloodGroup}
                    </span>
                    <div>
                      <p className="text-[13px] font-semibold text-ink-900">
                        {request.unitsNeeded} unit{request.unitsNeeded === 1 ? '' : 's'} needed
                      </p>
                      <p className="text-[11px] text-ink-500">
                        {new Date(request.createdAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusTone(request.status)}`}
                    >
                      {request.status}
                    </span>
                    {request.status === 'OPEN' ? (
                      <button
                        type="button"
                        className="btn-secondary !px-3 !py-1.5 !text-[11px]"
                        onClick={() => void closeRequest(request.bloodRequestId)}
                        disabled={closing === request.bloodRequestId}
                      >
                        {closing === request.bloodRequestId ? 'Closing…' : 'Close'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {request.note ? (
                  <p className="mt-2 text-[12px] leading-relaxed text-ink-600">{request.note}</p>
                ) : null}

                <p className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold text-ink-700">
                  <Users size={12} /> {request.donorsOnWay} donor(s) on the way
                </p>

                {request.responses.length > 0 ? (
                  <ul className="mt-2 space-y-1.5">
                    {request.responses.map((donor) => (
                      <li
                        key={donor.patientId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50/70 px-2.5 py-1.5 text-[11.5px] text-ink-600"
                      >
                        <span>
                          <span className="font-semibold text-ink-800">{donor.name}</span>
                          {donor.bloodGroup ? ` · ${donor.bloodGroup}` : ''}
                          {donor.city ? ` · ${donor.city}` : ''}
                          {donor.note ? ` · “${donor.note}”` : ''}
                        </span>
                        <a
                          href={`tel:${donor.contact}`}
                          className="inline-flex items-center gap-1 font-semibold text-brand-700"
                        >
                          <Phone size={11} /> {donor.contact}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Nearest blood banks"
            subtitle="Ordered by distance from your hospital; phone numbers are always shown"
            icon={MapPin}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                {directory?.count ?? 0}
              </span>
            }
          />
          <div className="card-pad space-y-3">
            {directoryLoading && !directory ? <LoadingBlock label="Loading blood banks" /> : null}
            {directoryError && !directory ? (
              <ErrorState message={directoryError} onRetry={refreshBanks} />
            ) : null}
            {directory && directory.banks.length === 0 ? (
              <EmptyState
                title="No blood banks saved yet"
                description="Add the blood banks your hospital calls. Once saved, they are listed nearest-first for every shift."
              />
            ) : null}
            {smsError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                {smsError}
              </div>
            ) : null}

            {directory?.banks.map((bank) => (
              <div key={bank.bloodBankId} className="rounded-xl border border-ink-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-ink-900">{bank.name}</p>
                    <p className="mt-0.5 text-[11.5px] text-ink-500">
                      {bank.address}, {bank.city}
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-400">
                      {bank.distanceKm} km from your hospital
                      {bank.notes ? ` · ${bank.notes}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={`tel:${bank.phone}`}
                      className="btn-secondary !px-3 !py-1.5 !text-[11px]"
                    >
                      <Phone size={12} /> {bank.phone}
                    </a>
                    <button
                      type="button"
                      className="btn-primary !px-3 !py-1.5 !text-[11px]"
                      onClick={() => {
                        setSmsFor(smsFor === bank.bloodBankId ? null : bank.bloodBankId);
                        setSmsError(null);
                      }}
                    >
                      <MessageSquare size={12} /> SMS
                    </button>
                    {bank.ownedByMyHospital ? (
                      <button
                        type="button"
                        className="btn-secondary !px-2.5 !py-1.5 !text-[11px] text-red-600"
                        onClick={() => void removeBank(bank.bloodBankId, bank.name)}
                        aria-label={`Remove ${bank.name}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    ) : null}
                  </div>
                </div>

                {smsFor === bank.bloodBankId ? (
                  <div className="mt-3 rounded-xl border border-ink-200 bg-ink-50/60 p-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_90px]">
                      <div>
                        <label htmlFor={`smsGroup-${bank.bloodBankId}`} className="label">
                          Blood type
                        </label>
                        <select
                          id={`smsGroup-${bank.bloodBankId}`}
                          className="input"
                          value={smsGroup}
                          onChange={(event) => setSmsGroup(event.target.value as BloodGroup)}
                        >
                          {BLOOD_GROUPS.map((group) => (
                            <option key={group} value={group}>
                              {group}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`smsUnits-${bank.bloodBankId}`} className="label">
                          Units
                        </label>
                        <input
                          id={`smsUnits-${bank.bloodBankId}`}
                          type="number"
                          min={1}
                          max={50}
                          className="input"
                          value={smsUnits}
                          onChange={(event) => setSmsUnits(event.target.value)}
                        />
                      </div>
                    </div>
                    <input
                      className="input mt-2"
                      maxLength={300}
                      value={smsNote}
                      onChange={(event) => setSmsNote(event.target.value)}
                      placeholder="Optional note, e.g. needed within 2 hours"
                      aria-label="Note to the blood bank"
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <p className="text-[10.5px] text-ink-400">
                        Sent as an SMS from your hospital account.
                      </p>
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1.5 !text-[11px]"
                        onClick={() => void sendSms(bank.bloodBankId)}
                        disabled={smsBusy === bank.bloodBankId}
                      >
                        {smsBusy === bank.bloodBankId ? (
                          <>
                            <Loader2 size={12} className="animate-spin" /> Sending…
                          </>
                        ) : (
                          <>
                            <Send size={12} /> Send SMS
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : null}

                {smsResult[bank.bloodBankId] ? (
                  <div
                    className={`mt-2 rounded-xl border px-3.5 py-2 text-[11.5px] ${
                      smsResult[bank.bloodBankId].status === 'SENT'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {smsResult[bank.bloodBankId].message}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Add a blood bank"
            subtitle="Saved to the shared directory with its phone number"
            icon={Plus}
          />
          <form className="card-pad space-y-3" onSubmit={(event) => void addBank(event)}>
            <div>
              <label htmlFor="bankName" className="label">
                Blood bank name
              </label>
              <input
                id="bankName"
                className="input"
                value={bankName}
                maxLength={120}
                onChange={(event) => setBankName(event.target.value)}
                placeholder="Red Cross Blood Bank, Hubballi"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="bankPhone" className="label">
                  Phone number
                </label>
                <input
                  id="bankPhone"
                  className="input"
                  value={bankPhone}
                  maxLength={20}
                  onChange={(event) => setBankPhone(event.target.value)}
                  placeholder="+91 836 123 4567"
                />
              </div>
              <div>
                <label htmlFor="bankCity" className="label">
                  City
                </label>
                <input
                  id="bankCity"
                  className="input"
                  value={bankCity}
                  maxLength={80}
                  onChange={(event) => setBankCity(event.target.value)}
                  placeholder="Hubballi"
                />
              </div>
            </div>
            <div>
              <label htmlFor="bankAddress" className="label">
                Address
              </label>
              <input
                id="bankAddress"
                className="input"
                value={bankAddress}
                maxLength={200}
                onChange={(event) => setBankAddress(event.target.value)}
                placeholder="PB Road, Vidyanagar"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="bankLat" className="label">
                  Latitude
                </label>
                <input
                  id="bankLat"
                  className="input"
                  value={bankLat}
                  onChange={(event) => {
                    setBankLat(event.target.value);
                    bankLocation.clear();
                  }}
                  placeholder="15.3647"
                />
              </div>
              <div>
                <label htmlFor="bankLon" className="label">
                  Longitude
                </label>
                <input
                  id="bankLon"
                  className="input"
                  value={bankLon}
                  onChange={(event) => {
                    setBankLon(event.target.value);
                    bankLocation.clear();
                  }}
                  placeholder="75.1240"
                />
              </div>
            </div>
            <DeviceLocationButton
              location={bankLocation}
              hint="Fills the coordinates used for nearest-first order."
            />
            <div>
              <label htmlFor="bankNotes" className="label">
                Notes <span className="text-ink-400">(optional)</span>
              </label>
              <input
                id="bankNotes"
                className="input"
                value={bankNotes}
                maxLength={300}
                onChange={(event) => setBankNotes(event.target.value)}
                placeholder="24×7, platelets available"
              />
            </div>

            {bankError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                {bankError}
              </div>
            ) : null}
            {bankMessage ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800">
                {bankMessage}
              </div>
            ) : null}

            <button type="submit" className="btn-primary w-full" disabled={savingBank}>
              {savingBank ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Saving…
                </>
              ) : (
                <>
                  <Plus size={15} /> Add blood bank
                </>
              )}
            </button>
          </form>
        </Card>
      </div>
    </AppShell>
  );
}
