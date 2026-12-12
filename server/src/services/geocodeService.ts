import { env } from '../config/env';

/**
 * Address search for the dispatch console.
 *
 * Nominatim's public instance is keyless but rate limited, so results are
 * cached and requests carry an identifying User-Agent. When the service cannot
 * be reached the caller gets a 503 and the forms still accept coordinates
 * typed by hand - address search is never the only way to set a location.
 */

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  type: string | null;
}

const TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_LIMIT = 200;

const cache = new Map<string, { at: number; results: GeocodeResult[] }>();

export class GeocodeError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GeocodeError';
  }
}

export async function searchAddresses(query: string): Promise<GeocodeResult[]> {
  const key = query.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.results;

  const url =
    `${env.geocoderBaseUrl.replace(/\/$/, '')}/search` +
    `?format=jsonv2&limit=5&addressdetails=0&q=${encodeURIComponent(query)}`;

  let body: unknown;
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'GoldenHour/0.14 (academic emergency-response project)',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new GeocodeError(
        'GEOCODER_UNAVAILABLE',
        503,
        `The address service answered with ${response.status}. Enter the coordinates manually instead.`,
      );
    }
    body = await response.json();
  } catch (error) {
    if (error instanceof GeocodeError) throw error;
    throw new GeocodeError(
      'GEOCODER_UNAVAILABLE',
      503,
      'Address search could not reach the geocoding service. Enter the coordinates manually instead.',
    );
  }

  const rows = Array.isArray(body) ? body : [];
  const results: GeocodeResult[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    const label = typeof row.display_name === 'string' ? row.display_name : '';
    if (!label || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    results.push({
      label,
      lat,
      lon,
      type: typeof row.type === 'string' ? row.type : null,
    });
  }

  if (cache.size >= CACHE_LIMIT) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { at: Date.now(), results });
  return results;
}
