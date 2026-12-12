import { useState } from 'react';
import {
  Ambulance,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Gauge,
  MapPin,
  Navigation,
  Route,
  Siren,
  TrafficCone,
  UserRound,
} from 'lucide-react';
import { CorridorMap } from './CorridorMap';
import { usePolledResource } from '../../lib/usePolledResource';
import type { MissionTracking } from '../../lib/types';


function ageLabel(seconds: number | null): string {
  if (seconds === null) return 'no GPS fix yet';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

/**
 * The mission view a patient sees by default and a hospital opens on demand.
 * ETA and geometry come from /api/tracking, which uses the road router and the
 * ambulance's latest reported GPS position. It never invents movement.
 */
export function AmbulanceTrackingPanel({
  requestId,
  collapsible = false,
}: {
  requestId: string;
  /** Hospitals start with only the live ETA and expand the map on click. */
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(!collapsible);
  const { data, error, loading } = usePolledResource<MissionTracking>(
    `/tracking/${requestId}`,
    2500,
  );

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0b1220] px-4 py-3 text-[12px] text-slate-400">
        Calculating live ambulance position…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-red-900/60 bg-[#1a0c0c] px-4 py-3 text-[12px] text-red-300">
        Live tracking is unavailable: {error}
      </div>
    );
  }

  if (!data) return null;

  const ambulance = data.ambulance;
  const geometry = data.route.geometry?.length ? data.route.geometry : [];
  const destinationLabel =
    data.destination.kind === 'PATIENT' ? 'Patient scene' : data.hospital?.name ?? 'Hospital';

  if (collapsible && !expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="group flex w-full items-center gap-3 rounded-xl border border-slate-800 bg-[#0b1220] px-3 py-2.5 text-left transition hover:border-red-500/60"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-red-500/15 text-red-400">
          <Ambulance size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
            {data.active ? 'Live ambulance' : 'Mission complete'}
          </span>
          <span className="block truncate text-[11.5px] text-slate-200">
            {ambulance?.regNo ?? 'Ambulance'} → {destinationLabel}
          </span>
        </span>
        <span className="text-right">
          <span className="block text-[22px] font-bold leading-none tabular-nums text-white">
            {String(data.etaMinutes).padStart(2, '0')}
            <span className="ml-1 text-[9px] font-semibold text-slate-400">MIN</span>
          </span>
          <span className="mt-0.5 block text-[9.5px] font-semibold text-red-400 group-hover:underline">
            View live map
          </span>
        </span>
      </button>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0a101c] text-slate-100 shadow-xl shadow-slate-950/30">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-[#0d1626] px-4 py-2.5">
        <span className="grid h-7 w-7 place-items-center rounded-md bg-red-500/15 text-red-400">
          <Siren size={15} />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300">
            GoldenHour emergency corridor
          </p>
          <p className="text-[9.5px] text-slate-500">
            {data.requestId} · live mission {data.phase.replaceAll('_', ' ').toLowerCase()}
          </p>
        </div>
        <span
          className={`ml-auto inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
            data.missionStatus === 'ACTIVE'
              ? 'border-red-500/40 bg-red-500/10 text-red-400'
              : data.missionStatus === 'COMPLETE'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                : 'border-slate-600 bg-slate-700/30 text-slate-300'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              data.missionStatus === 'ACTIVE' ? 'animate-pulse bg-red-400' : 'bg-current'
            }`}
          />
          {data.missionStatus === 'ACTIVE'
            ? `Mission active · ${data.severity.toLowerCase()}`
            : data.missionStatus === 'COMPLETE'
              ? 'Mission complete'
              : 'Awaiting assignment'}
        </span>
        {collapsible ? (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-slate-500"
          >
            <ChevronUp size={12} /> Hide map
          </button>
        ) : null}
      </div>

      <div className="grid gap-0 lg:grid-cols-[215px_1fr_225px]">
        <div className="space-y-3 border-b border-slate-800 p-4 lg:border-b-0 lg:border-r">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-500">
              Current leg
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
              {data.phase === 'TO_HOSPITAL' ? (
                <Building2 size={13} className="text-red-400" />
              ) : (
                <MapPin size={13} className="text-red-400" />
              )}
              {data.phase === 'TO_PATIENT'
                ? 'To the patient'
                : data.phase === 'TO_HOSPITAL'
                  ? 'To the hospital'
                  : data.phase === 'CLOSED'
                    ? 'Mission closed'
                    : 'Awaiting dispatch'}
            </p>
            <p className="mt-1 text-[10.5px] leading-snug text-slate-400">
              {destinationLabel} · {data.destination.label}
            </p>
            {data.hospitalDecision ? (
              <p
                className={`mt-1.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                  data.hospitalDecision === 'ACCEPTED'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : data.hospitalDecision === 'DECLINED'
                      ? 'bg-red-500/15 text-red-300'
                      : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {data.hospitalDecision === 'ACCEPTED'
                  ? 'Hospital accepted'
                  : data.hospitalDecision === 'DECLINED'
                    ? 'Hospital declined'
                    : 'Awaiting hospital acceptance'}
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
            <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              <Ambulance size={11} /> Vehicle
            </p>
            <p className="mt-1 text-[12px] font-semibold text-slate-100">
              {ambulance?.regNo ?? 'Unassigned'}
            </p>
            <p className="text-[10px] text-slate-400">
              {ambulance?.status?.toLowerCase() ?? 'waiting'} · GPS{' '}
              {ageLabel(ambulance?.locationAgeSeconds ?? null)}
            </p>
            {(ambulance?.locationAgeSeconds ?? 0) > 1800 ? (
              <p className="mt-1 rounded bg-amber-500/10 px-1.5 py-1 text-[9.5px] leading-snug text-amber-300">
                GPS fix is stale. ETA and distance use the last reported
                position, so they can be far too high.
              </p>
            ) : null}
            {data.bedType ? (
              <p className="mt-1 inline-block rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-300">
                {data.bedType} bed
              </p>
            ) : null}
          </div>

          <div>
            <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              <UserRound size={11} /> Crew
            </p>
            <p className="mt-1 text-[11px] text-slate-200">
              {ambulance?.driverName ?? 'Driver not recorded'}
              {ambulance?.driverPhone ? (
                <span className="ml-1 text-[10px] text-slate-500">{ambulance.driverPhone}</span>
              ) : null}
            </p>
            <p className="text-[10px] text-slate-500">
              {ambulance?.paramedicName ?? 'Paramedic not recorded'}
              {ambulance?.paramedicPhone ? (
                <span className="ml-1 text-[10px] text-slate-600">{ambulance.paramedicPhone}</span>
              ) : null}
            </p>
          </div>

          <div className="border-t border-slate-800 pt-2">
            <p className="flex items-center gap-1 text-[9.5px] text-slate-500">
              <Route size={10} /> {data.route.source} route
            </p>
            <p className="mt-0.5 text-[9.5px] text-slate-600">
              Re-checked every 5 seconds
            </p>
          </div>
        </div>

        <div className="relative min-h-[300px] border-b border-slate-800 lg:border-b-0 lg:border-r">
          <CorridorMap
            requestId={data.requestId}
            geometry={geometry}
            regNo={ambulance?.regNo ?? null}
            destinationKind={data.destination.kind}
            destinationLabel={destinationLabel}
            routeSource={data.route.source}
            distanceKm={data.distanceKm}
          />

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 bg-[#0d1626] px-3 py-2 text-[9.5px] text-slate-400">
            <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
            <span className="font-semibold uppercase tracking-wide text-slate-300">
              Live
            </span>
            <span className="min-w-0 flex-1 truncate">{data.route.detail}</span>
          </div>
        </div>

        <div className="space-y-3 p-4">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-500">
              Estimated arrival
            </p>
            <p className="mt-1 flex items-end gap-1.5">
              <span className="text-[42px] font-bold leading-none tabular-nums text-white">
                {String(data.etaMinutes).padStart(2, '0')}
              </span>
              <span className="mb-1 text-[11px] font-semibold text-slate-400">MIN</span>
            </p>
            <p className="mt-1 flex items-center gap-1 text-[10.5px] text-slate-400">
              <Navigation size={10} /> {data.distanceKm.toFixed(2)} km remaining
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
              <Clock3 size={10} /> {data.route.source === 'tomtom' ? 'Live traffic' : 'Road estimate'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
            <p className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              Destination
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-100">
              {data.destination.kind === 'PATIENT' ? (
                <MapPin size={12} className="text-red-400" />
              ) : (
                <Building2 size={12} className="text-red-400" />
              )}
              {data.destination.kind === 'PATIENT'
                ? 'Patient location'
                : data.hospital?.name ?? 'Hospital'}
            </p>
            <p className="text-[9.5px] text-slate-500">{data.destination.label}</p>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
            <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              <TrafficCone size={10} /> Traffic
            </p>
            {data.route.traffic.available ? (
              <>
                <p className="mt-1 text-[11.5px] font-semibold text-slate-100">
                  +{data.route.traffic.delayMinutes} min delay
                </p>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-red-400"
                    style={{
                      width: `${Math.min(100, data.route.traffic.delayMinutes * 12 + 18)}%`,
                    }}
                  />
                </div>
                <p className="mt-1 text-[9px] text-slate-500">
                  {data.route.traffic.factor}× free-flow time
                </p>
              </>
            ) : (
              <p className="mt-1 text-[10px] leading-snug text-slate-400">
                No live traffic provider configured; ETA uses the road route.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
            <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              <Gauge size={10} /> Vehicle status
            </p>
            <p className="mt-1 text-[10.5px] text-slate-300">
              {ambulance?.status?.toLowerCase() ?? 'waiting'} · route avg{' '}
              {ambulance?.estimatedSpeedKmh ?? 0} km/h
            </p>
            <p className="text-[9px] text-slate-500">
              Last GPS {ageLabel(ambulance?.locationAgeSeconds ?? null)}
            </p>
          </div>

          {collapsible ? (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-slate-200"
            >
              <ChevronDown size={12} /> Collapse to ETA only
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
