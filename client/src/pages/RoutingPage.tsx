import { useState } from 'react';
import { ArrowLeft, Car, Gauge, MapPin, Navigation, Route, Search, TrafficCone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { AddressSearch } from '../components/ui/AddressSearch';
import { Card, CardHeader } from '../components/ui/Card';
import { DeviceLocationButton } from '../components/ui/DeviceLocationButton';
import { useDeviceLocation } from '../lib/useDeviceLocation';
import { api, describeApiError } from '../lib/api';
import type { RouteEstimate } from '../lib/types';

const SOURCE_LABEL: Record<RouteEstimate['source'], string> = {
  tomtom: 'TomTom road route with live traffic',
  osrm: 'OSRM road route',
  'straight-line': 'Straight-line fallback',
};

export function RoutingPage() {
  const [fromLat, setFromLat] = useState('15.3647');
  const [fromLon, setFromLon] = useState('75.124');
  const [toLat, setToLat] = useState('');
  const [toLon, setToLon] = useState('');
  const [fromLabel, setFromLabel] = useState('Current incident (default)');
  const [toLabel, setToLabel] = useState('');
  const [route, setRoute] = useState<RouteEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fromLocation = useDeviceLocation((lat, lon) => {
    setFromLat(lat);
    setFromLon(lon);
    setFromLabel('This device');
  });

  const calculate = async () => {
    setError(null);
    const values = [fromLat, fromLon, toLat, toLon].map(Number);
    if (values.some((value) => !Number.isFinite(value))) {
      setError('Enter valid latitude and longitude for both points.');
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<{ route: RouteEstimate }>('/dispatch/route', {
        params: {
          fromLat: values[0],
          fromLon: values[1],
          toLat: values[2],
          toLon: values[3],
        },
      });
      setRoute(response.data.route);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppShell
      title="Routing & ETA"
      subtitle="Road distance, traffic-aware travel time and address lookup"
      onRefresh={() => (route ? void calculate() : undefined)}
    >
      <Link
        to="/dispatcher"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to command center
      </Link>

      <PageHeader
        eyebrow="Dispatch tools"
        title="Plan a response route"
        description="Routes come from TomTom with live traffic when TOMTOM_API_KEY is set, otherwise from the keyless OSRM service. If neither answers, the page clearly falls back to straight-line distance."
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader title="From" subtitle="Incident, station or current device" icon={MapPin} />
          <div className="card-pad space-y-3">
            <AddressSearch
              label="Search the starting address"
              onPick={(result) => {
                setFromLat(String(result.lat));
                setFromLon(String(result.lon));
                setFromLabel(result.label);
              }}
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="fromLat" className="label">Latitude</label>
                <input
                  id="fromLat"
                  className="input"
                  inputMode="decimal"
                  value={fromLat}
                  onChange={(event) => {
                    setFromLat(event.target.value);
                    fromLocation.clear();
                  }}
                />
              </div>
              <div>
                <label htmlFor="fromLon" className="label">Longitude</label>
                <input
                  id="fromLon"
                  className="input"
                  inputMode="decimal"
                  value={fromLon}
                  onChange={(event) => {
                    setFromLon(event.target.value);
                    fromLocation.clear();
                  }}
                />
              </div>
            </div>
            <DeviceLocationButton location={fromLocation} label="Use this device's position" />
            <p className="text-[11px] text-ink-400">Selected: {fromLabel || 'manual coordinates'}</p>
          </div>
        </Card>

        <Card>
          <CardHeader title="To" subtitle="Hospital, scene or destination" icon={Navigation} />
          <div className="card-pad space-y-3">
            <AddressSearch
              label="Search the destination address"
              onPick={(result) => {
                setToLat(String(result.lat));
                setToLon(String(result.lon));
                setToLabel(result.label);
              }}
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="toLat" className="label">Latitude</label>
                <input
                  id="toLat"
                  className="input"
                  inputMode="decimal"
                  value={toLat}
                  onChange={(event) => setToLat(event.target.value)}
                  placeholder="15.3663"
                />
              </div>
              <div>
                <label htmlFor="toLon" className="label">Longitude</label>
                <input
                  id="toLon"
                  className="input"
                  inputMode="decimal"
                  value={toLon}
                  onChange={(event) => setToLon(event.target.value)}
                  placeholder="75.1238"
                />
              </div>
            </div>
            <p className="text-[11px] text-ink-400">
              {toLabel || 'Pick an address above or type coordinates.'}
            </p>
            <button
              type="button"
              className="btn-primary w-full"
              onClick={() => void calculate()}
              disabled={loading}
            >
              <Route size={15} /> {loading ? 'Calculating…' : 'Calculate road route'}
            </button>
            {error ? (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11.5px] text-red-700">
                {error}
              </p>
            ) : null}
          </div>
        </Card>
      </div>

      {route ? (
        <Card className="mt-5">
          <CardHeader
            title="Route estimate"
            subtitle={SOURCE_LABEL[route.source]}
            icon={Car}
            action={
              <span className="rounded-md bg-ink-100 px-2 py-1 text-[10.5px] font-semibold text-ink-600">
                {route.source}
              </span>
            }
          />
          <div className="card-pad grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-ink-200/70 p-3.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                Road distance
              </p>
              <p className="mt-1 text-[24px] font-bold tabular-nums text-ink-900">
                {route.distanceKm.toFixed(2)} <span className="text-[12px] font-medium text-ink-400">km</span>
              </p>
            </div>
            <div className="rounded-xl border border-ink-200/70 p-3.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                ETA
              </p>
              <p className="mt-1 text-[24px] font-bold tabular-nums text-ink-900">
                {route.etaMinutes} <span className="text-[12px] font-medium text-ink-400">min</span>
              </p>
            </div>
            <div className="rounded-xl border border-ink-200/70 p-3.5">
              <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-400">
                <TrafficCone size={12} /> Traffic
              </p>
              {route.traffic.available ? (
                <p className="mt-1 text-[14px] font-semibold text-ink-900">
                  +{route.traffic.delayMinutes} min delay
                  <span className="ml-1 text-[11px] font-medium text-ink-400">
                    ({route.traffic.factor}× free flow)
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-[12px] font-medium text-amber-700">
                  No live traffic provider configured
                </p>
              )}
            </div>
          </div>
          <div className="flex items-start gap-2 px-5 pb-5 text-[11.5px] text-ink-500">
            <Gauge size={13} className="mt-0.5 shrink-0 text-ink-400" />
            <span>{route.detail}</span>
          </div>
        </Card>
      ) : (
        <Card className="mt-5">
          <div className="flex flex-wrap items-center gap-2 px-5 py-4 text-[12px] text-ink-500">
            <Search size={14} className="text-ink-400" />
            Address search is optional: type coordinates by hand if the geocoder is
            unavailable or the destination has no street address.
          </div>
        </Card>
      )}
    </AppShell>
  );
}
