import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MapPin,
  PlusCircle,
  Power,
  RefreshCw,
  Save,
  Satellite,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, ErrorState, LoadingBlock } from '../components/ui/Card';
import { AmbulanceStatusChip } from '../components/ui/Badges';
import { DeviceLocationButton } from '../components/ui/DeviceLocationButton';
import { useDeviceLocation } from '../lib/useDeviceLocation';
import { api, describeApiError } from '../lib/api';
import type { AmbulanceStatus, FleetAmbulance, NearbyAmbulance } from '../lib/types';
import { useRealtime } from '../lib/realtime';

interface EditState {
  regNo: string;
  status: AmbulanceStatus;
  active: boolean;
  lat: string;
  lon: string;
  driverName: string;
  driverPhone: string;
  paramedicName: string;
  paramedicPhone: string;
}

const emptyEdit: EditState = {
  regNo: '',
  status: 'AVAILABLE',
  active: true,
  lat: '',
  lon: '',
  driverName: '',
  driverPhone: '',
  paramedicName: '',
  paramedicPhone: '',
};

export function FleetPage() {
  const [fleet, setFleet] = useState<FleetAmbulance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [regNo, setRegNo] = useState('');
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [status, setStatus] = useState<AmbulanceStatus>('AVAILABLE');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [selectedId, setSelectedId] = useState('');
  const [edit, setEdit] = useState<EditState>(emptyEdit);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState('');

  const addLocation = useDeviceLocation(
    (nextLat, nextLon) => {
      setLat(nextLat);
      setLon(nextLon);
    },
    { auto: true },
  );

  const editLocation = useDeviceLocation((nextLat, nextLon) => {
    setEdit((current) => ({ ...current, lat: nextLat, lon: nextLon }));
  });

  const load = useCallback(async () => {
    try {
      const response = await api.get<{ fleet: FleetAmbulance[] }>('/ambulances');
      setFleet(response.data.fleet);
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

  const beginEdit = (vehicle: FleetAmbulance) => {
    setSelectedId(vehicle.ambulanceId);
    setEditError(null);
    setNotice(null);
    setEdit({
      regNo: vehicle.regNo,
      status: vehicle.status,
      active: vehicle.active,
      lat: String(vehicle.location.lat),
      lon: String(vehicle.location.lon),
      driverName: vehicle.crew.driverName ?? '',
      driverPhone: vehicle.crew.driverPhone ?? '',
      paramedicName: vehicle.crew.paramedicName ?? '',
      paramedicPhone: vehicle.crew.paramedicPhone ?? '',
    });
  };

  const addAmbulance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await api.post<{ ambulance: NearbyAmbulance }>('/ambulances', {
        regNo: regNo.trim(),
        lat: Number(lat),
        lon: Number(lon),
        status,
      });
      setRegNo('');
      setLat('');
      setLon('');
      await load();
    } catch (err) {
      setFormError(describeApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!selectedId) return;
    setWorking('save');
    setEditError(null);
    setNotice(null);
    try {
      const response = await api.patch<{ message: string }>(
        `/ambulances/${selectedId}`,
        {
          regNo: edit.regNo.trim(),
          status: edit.status,
          active: edit.active,
          lat: Number(edit.lat),
          lon: Number(edit.lon),
          driverName: edit.driverName.trim() || null,
          driverPhone: edit.driverPhone.trim() || null,
          paramedicName: edit.paramedicName.trim() || null,
          paramedicPhone: edit.paramedicPhone.trim() || null,
        },
      );
      setNotice(response.data.message);
      await load();
    } catch (err) {
      setEditError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  const toggleActive = async (vehicle: FleetAmbulance) => {
    setWorking(vehicle.ambulanceId);
    setEditError(null);
    setNotice(null);
    try {
      const response = await api.patch<{ message: string }>(
        `/ambulances/${vehicle.ambulanceId}`,
        { active: !vehicle.active },
      );
      setNotice(response.data.message);
      await load();
      if (selectedId === vehicle.ambulanceId) {
        setEdit((current) => ({ ...current, active: !vehicle.active }));
      }
    } catch (err) {
      setEditError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  const pushLiveLocation = (vehicle: FleetAmbulance) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setEditError('This browser does not expose a device location.');
      return;
    }
    setWorking(`gps:${vehicle.ambulanceId}`);
    setEditError(null);
    setNotice(null);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const nextLat = Number(position.coords.latitude.toFixed(6));
        const nextLon = Number(position.coords.longitude.toFixed(6));
        try {
          const response = await api.patch<{ message: string }>(
            `/ambulances/${vehicle.ambulanceId}/location`,
            { lat: nextLat, lon: nextLon },
          );
          setNotice(response.data.message);
          if (selectedId === vehicle.ambulanceId) {
            setEdit((current) => ({
              ...current,
              lat: String(nextLat),
              lon: String(nextLon),
            }));
          }
          await load();
        } catch (err) {
          setEditError(describeApiError(err));
        } finally {
          setWorking('');
        }
      },
      (failure) => {
        setWorking('');
        setEditError(
          failure.code === failure.PERMISSION_DENIED
            ? 'Location permission is blocked. Allow it in the browser settings, or type the coordinates.'
            : 'Could not read this device location. Type the coordinates instead.',
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  const selected = fleet.find((vehicle) => vehicle.ambulanceId === selectedId) ?? null;

  return (
    <AppShell
      title="Ambulance fleet"
      subtitle="Vehicles, crew, live GPS positions and availability"
      onRefresh={() => void load()}
    >
      <Link
        to="/dispatcher"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to command center
      </Link>

      <PageHeader
        eyebrow="Fleet management"
        title="Every vehicle, its crew and its last known position"
        description="Editing a vehicle keeps its case history. Deactivating one retires it from dispatch without deleting it; a vehicle on an open case must be reassigned or closed first."
        action={
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => void load()}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {notice ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[12px] text-emerald-800">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X size={14} />
          </button>
        </div>
      ) : null}
      {editError ? (
        <div className="mb-4 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {editError}
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1fr_1.3fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Register an ambulance" icon={PlusCircle} />
            <form className="card-pad space-y-3" onSubmit={(event) => void addAmbulance(event)}>
              <div>
                <label htmlFor="regNo" className="label">
                  Registration number
                </label>
                <input
                  id="regNo"
                  className="input"
                  value={regNo}
                  onChange={(event) => setRegNo(event.target.value)}
                  placeholder="KA-25-AB-4821"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ambLat" className="label">
                    Latitude
                  </label>
                  <input
                    id="ambLat"
                    className="input"
                    inputMode="decimal"
                    value={lat}
                    onChange={(event) => {
                      setLat(event.target.value);
                      addLocation.clear();
                    }}
                    placeholder="15.3647"
                  />
                </div>
                <div>
                  <label htmlFor="ambLon" className="label">
                    Longitude
                  </label>
                  <input
                    id="ambLon"
                    className="input"
                    inputMode="decimal"
                    value={lon}
                    onChange={(event) => {
                      setLon(event.target.value);
                      addLocation.clear();
                    }}
                    placeholder="75.1240"
                  />
                </div>
              </div>
              <DeviceLocationButton
                location={addLocation}
                hint="Filled automatically if you allow location access."
              />
              <div>
                <label htmlFor="ambStatus" className="label">
                  Status
                </label>
                <select
                  id="ambStatus"
                  className="input"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as AmbulanceStatus)}
                >
                  <option value="AVAILABLE">AVAILABLE</option>
                  <option value="BUSY">BUSY</option>
                  <option value="OFFLINE">OFFLINE</option>
                </select>
              </div>

              {formError ? (
                <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {formError}
                </div>
              ) : null}

              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 size={15} className="animate-spin" /> Adding…
                  </>
                ) : (
                  <>
                    <PlusCircle size={15} /> Add ambulance
                  </>
                )}
              </button>
            </form>
          </Card>

          {selected ? (
            <Card>
              <CardHeader
                title={`Edit ${selected.regNo}`}
                subtitle="Crew details and current position"
                icon={AmbulanceIcon}
                action={
                  <button
                    type="button"
                    className="text-[11px] font-semibold text-ink-500 hover:text-ink-700"
                    onClick={() => {
                      setSelectedId('');
                      setEditError(null);
                    }}
                  >
                    Close
                  </button>
                }
              />
              <div className="card-pad space-y-3">
                <div>
                  <label htmlFor="editRegNo" className="label">
                    Registration number
                  </label>
                  <input
                    id="editRegNo"
                    className="input"
                    value={edit.regNo}
                    onChange={(event) => setEdit({ ...edit, regNo: event.target.value })}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="editStatus" className="label">
                      Status
                    </label>
                    <select
                      id="editStatus"
                      className="input"
                      value={edit.status}
                      onChange={(event) =>
                        setEdit({ ...edit, status: event.target.value as AmbulanceStatus })
                      }
                    >
                      <option value="AVAILABLE">AVAILABLE</option>
                      <option value="BUSY">BUSY</option>
                      <option value="OFFLINE">OFFLINE</option>
                    </select>
                  </div>
                  <div>
                    <span className="label">Fleet state</span>
                    <label className="flex items-center gap-2 rounded-xl border border-ink-200 px-3 py-2 text-[12px] text-ink-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-600"
                        checked={edit.active}
                        onChange={(event) => setEdit({ ...edit, active: event.target.checked })}
                      />
                      Active in dispatch
                    </label>
                  </div>
                </div>

                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-500">
                    <Users size={12} /> Crew
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="driverName" className="label">
                        Driver
                      </label>
                      <input
                        id="driverName"
                        className="input"
                        value={edit.driverName}
                        maxLength={80}
                        onChange={(event) =>
                          setEdit({ ...edit, driverName: event.target.value })
                        }
                        placeholder="Driver name"
                      />
                    </div>
                    <div>
                      <label htmlFor="driverPhone" className="label">
                        Driver phone
                      </label>
                      <input
                        id="driverPhone"
                        className="input"
                        inputMode="tel"
                        value={edit.driverPhone}
                        maxLength={20}
                        onChange={(event) =>
                          setEdit({ ...edit, driverPhone: event.target.value })
                        }
                        placeholder="10-15 digits"
                      />
                    </div>
                    <div>
                      <label htmlFor="paramedicName" className="label">
                        Paramedic
                      </label>
                      <input
                        id="paramedicName"
                        className="input"
                        value={edit.paramedicName}
                        maxLength={80}
                        onChange={(event) =>
                          setEdit({ ...edit, paramedicName: event.target.value })
                        }
                        placeholder="Paramedic name"
                      />
                    </div>
                    <div>
                      <label htmlFor="paramedicPhone" className="label">
                        Paramedic phone
                      </label>
                      <input
                        id="paramedicPhone"
                        className="input"
                        inputMode="tel"
                        value={edit.paramedicPhone}
                        maxLength={20}
                        onChange={(event) =>
                          setEdit({ ...edit, paramedicPhone: event.target.value })
                        }
                        placeholder="10-15 digits"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-500">
                    <MapPin size={12} /> Position
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="editLat" className="label">
                        Latitude
                      </label>
                      <input
                        id="editLat"
                        className="input"
                        inputMode="decimal"
                        value={edit.lat}
                        onChange={(event) => {
                          setEdit({ ...edit, lat: event.target.value });
                          editLocation.clear();
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="editLon" className="label">
                        Longitude
                      </label>
                      <input
                        id="editLon"
                        className="input"
                        inputMode="decimal"
                        value={edit.lon}
                        onChange={(event) => {
                          setEdit({ ...edit, lon: event.target.value });
                          editLocation.clear();
                        }}
                      />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <DeviceLocationButton
                      location={editLocation}
                      label="Use this device's position"
                    />
                    <button
                      type="button"
                      className="btn-secondary !px-3 !py-1.5"
                      onClick={() => pushLiveLocation(selected)}
                      disabled={working === `gps:${selected.ambulanceId}`}
                    >
                      <Satellite size={14} /> Update live GPS
                    </button>
                  </div>
                  <p className="mt-1 text-[10.5px] text-ink-400">
                    Last position{' '}
                    {selected.lastLocationAt
                      ? new Date(selected.lastLocationAt).toLocaleString('en-IN')
                      : 'never recorded'}
                    {selected.openCase
                      ? ` · on case ${selected.openCase.requestId}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void saveEdit()}
                    disabled={working === 'save'}
                  >
                    <Save size={15} /> {working === 'save' ? 'Saving…' : 'Save changes'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void toggleActive(selected)}
                    disabled={working === selected.ambulanceId}
                  >
                    <Power size={14} /> {selected.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              </div>
            </Card>
          ) : null}
        </div>

        <Card>
          <CardHeader
            title="Fleet"
            subtitle="Active and retired vehicles"
            icon={AmbulanceIcon}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
                {fleet.length}
              </span>
            }
          />
          {loading ? <LoadingBlock label="Loading fleet" /> : null}
          {error && fleet.length === 0 ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : null}
          {!loading && fleet.length === 0 && !error ? (
            <p className="px-5 py-8 text-center text-[12px] text-ink-500">
              No ambulances registered yet. Add the first vehicle on the left.
            </p>
          ) : null}
          {fleet.length > 0 ? (
            <ul className="divide-y divide-ink-200/60">
              {fleet.map((vehicle) => (
                <li
                  key={vehicle.ambulanceId}
                  className={`px-5 py-3 ${vehicle.active ? '' : 'bg-ink-100/30'}`}
                >
                  <div className="flex items-center gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500">
                      <AmbulanceIcon size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-ink-900">
                        {vehicle.regNo}
                        {!vehicle.active ? (
                          <span className="rounded bg-ink-200 px-1.5 py-0.5 text-[9px] font-bold uppercase text-ink-600">
                            retired
                          </span>
                        ) : null}
                        {vehicle.openCase ? (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-blue-700">
                            on case
                          </span>
                        ) : null}
                      </p>
                      <p className="flex items-center gap-1 text-[11px] text-ink-500">
                        <MapPin size={10} /> {vehicle.location.label} ·{' '}
                        {vehicle.location.lat.toFixed(4)}, {vehicle.location.lon.toFixed(4)}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-ink-400">
                        {vehicle.crew.driverName || 'No driver recorded'}
                        {vehicle.crew.paramedicName
                          ? ` · ${vehicle.crew.paramedicName}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <AmbulanceStatusChip status={vehicle.status} />
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="rounded-md border border-ink-200 px-2 py-1 text-[10.5px] font-semibold text-ink-600 transition hover:border-brand-300 hover:text-brand-700"
                          onClick={() => beginEdit(vehicle)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="rounded-md border border-ink-200 px-2 py-1 text-[10.5px] font-semibold text-ink-600 transition hover:border-brand-300 hover:text-brand-700 disabled:opacity-60"
                          onClick={() => pushLiveLocation(vehicle)}
                          disabled={working === `gps:${vehicle.ambulanceId}`}
                          title="Send this device's GPS position"
                        >
                          GPS
                        </button>
                      </div>
                    </div>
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
