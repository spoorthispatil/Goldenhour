import { env } from '../config/env';
import { AVERAGE_SPEED_KMH, etaMinutes, haversineKm } from '../utils/geo';

/**
 * Dispatch routing.
 *
 * TomTom is used when TOMTOM_API_KEY is set because its response includes the
 * live traffic delay for the route. Without a key the public OSRM demo server
 * supplies the road distance and free-flow duration. If neither answers within
 * the timeout, the dispatcher still gets a straight-line estimate, clearly
 * labelled as such - never a fabricated road route.
 */

export type RouteSource = 'tomtom' | 'osrm' | 'straight-line';

export interface RouteEstimate {
  distanceKm: number;
  durationMinutes: number;
  etaMinutes: number;
  source: RouteSource;
  traffic: {
    available: boolean;
    provider: string | null;
    delayMinutes: number;
    factor: number;
  };
  detail: string | null;
  /** Road geometry for drawing the route. Straight-line fallback has 2 points. */
  geometry: { lat: number; lon: number }[];
}

interface LatLon {
  lat: number;
  lon: number;
}

const TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 60_000;
const CACHE_LIMIT = 500;

const cache = new Map<string, { at: number; value: RouteEstimate }>();

function round(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

function cacheKey(from: LatLon, to: LatLon): string {
  return `${round(from.lat)},${round(from.lon)}>${round(to.lat)},${round(to.lon)}`;
}

export function straightLineEstimate(from: LatLon, to: LatLon, detail?: string): RouteEstimate {
  const distanceKm = haversineKm(from, to);
  const eta = etaMinutes(distanceKm);
  return {
    distanceKm: Math.round(distanceKm * 100) / 100,
    durationMinutes: eta,
    etaMinutes: eta,
    source: 'straight-line',
    traffic: { available: false, provider: null, delayMinutes: 0, factor: 1 },
    detail: detail ?? `Straight-line estimate at ${AVERAGE_SPEED_KMH} km/h.`,
    geometry: [
      { lat: from.lat, lon: from.lon },
      { lat: to.lat, lon: to.lon },
    ],
  };
}

async function tryTomTom(from: LatLon, to: LatLon): Promise<RouteEstimate | null> {
  if (!env.tomtomApiKey) return null;
  const url =
    `https://api.tomtom.com/routing/1/calculateRoute/` +
    `${from.lat},${from.lon}:${to.lat},${to.lon}/json` +
    `?key=${encodeURIComponent(env.tomtomApiKey)}&traffic=true&travelMode=car&routeType=fastest`;

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      routes?: {
        summary?: {
          lengthInMeters?: number;
          travelTimeInSeconds?: number;
          trafficDelayInSeconds?: number;
        };
        legs?: { points?: { latitude?: number; longitude?: number }[] }[];
      }[];
    };
    const summary = body.routes?.[0]?.summary;
    const geometry = (body.routes?.[0]?.legs ?? [])
      .flatMap((leg) => leg.points ?? [])
      .filter(
        (point) =>
          Number.isFinite(point.latitude) && Number.isFinite(point.longitude),
      )
      .map((point) => ({ lat: point.latitude!, lon: point.longitude! }));
    if (!summary?.lengthInMeters || !summary.travelTimeInSeconds) return null;

    const distanceKm = summary.lengthInMeters / 1000;
    const durationMinutes = summary.travelTimeInSeconds / 60;
    const delayMinutes = Math.max(0, Math.round((summary.trafficDelayInSeconds ?? 0) / 60));
    const freeFlow = Math.max(durationMinutes - (summary.trafficDelayInSeconds ?? 0) / 60, 0.1);

    return {
      distanceKm: Math.round(distanceKm * 100) / 100,
      durationMinutes: Math.round(durationMinutes),
      etaMinutes: Math.max(1, Math.round(durationMinutes)),
      source: 'tomtom',
      traffic: {
        available: true,
        provider: 'tomtom',
        delayMinutes,
        factor: Math.round((durationMinutes / freeFlow) * 100) / 100,
      },
      detail: delayMinutes > 0
        ? `TomTom live traffic adds about ${delayMinutes} minute${delayMinutes === 1 ? '' : 's'}.`
        : 'TomTom reports no traffic delay on this route.',
      geometry:
        geometry.length >= 2
          ? geometry
          : [
              { lat: from.lat, lon: from.lon },
              { lat: to.lat, lon: to.lon },
            ],
    };
  } catch {
    return null;
  }
}

async function tryOsrm(from: LatLon, to: LatLon): Promise<RouteEstimate | null> {
  const base = env.routingBaseUrl.replace(/\/$/, '');
  const url =
    `${base}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}` +
    '?overview=full&geometries=geojson&alternatives=false&steps=false';

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      code?: string;
      routes?: {
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: [number, number][] };
      }[];
    };
    const route = body.routes?.[0];
    if (body.code !== 'Ok' || !route?.distance || !route.duration) return null;

    const distanceKm = route.distance / 1000;
    const durationMinutes = route.duration / 60;
    return {
      distanceKm: Math.round(distanceKm * 100) / 100,
      durationMinutes: Math.round(durationMinutes),
      etaMinutes: Math.max(1, Math.round(durationMinutes)),
      source: 'osrm',
      traffic: { available: false, provider: null, delayMinutes: 0, factor: 1 },
      detail:
        'Road route from OSRM. Live traffic is unavailable until TOMTOM_API_KEY is set.',
      geometry:
        (route.geometry?.coordinates ?? []).length >= 2
          ? route.geometry!.coordinates!.map(([lon, lat]) => ({ lat, lon }))
          : [
              { lat: from.lat, lon: from.lon },
              { lat: to.lat, lon: to.lon },
            ],
    };
  } catch {
    return null;
  }
}

export async function estimateRoute(from: LatLon, to: LatLon): Promise<RouteEstimate> {
  if (!env.routingEnabled) {
    return straightLineEstimate(from, to, 'Road routing is disabled (ROUTING_ENABLED=false).');
  }

  const key = cacheKey(from, to);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  // Automated tests never call the public routing services.
  if (process.env.NODE_ENV === 'test') {
    return straightLineEstimate(from, to, 'Routing skipped in the test environment.');
  }

  const estimate =
    (await tryTomTom(from, to)) ??
    (await tryOsrm(from, to)) ??
    straightLineEstimate(
      from,
      to,
      'The road routing service did not answer; ETA uses straight-line distance.',
    );

  if (cache.size >= CACHE_LIMIT) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { at: Date.now(), value: estimate });
  return estimate;
}

export function routingStatus() {
  return {
    enabled: env.routingEnabled,
    roadProvider: env.tomtomApiKey ? 'tomtom' : 'osrm',
    trafficConfigured: Boolean(env.tomtomApiKey),
    routingBaseUrl: env.routingBaseUrl,
    geocoderBaseUrl: env.geocoderBaseUrl,
  };
}
