import path from 'node:path';
import dotenv from 'dotenv';

// The .env file lives at the repository root, next to client/ and server/.
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
// Allow a server-local override during development.
dotenv.config();

function readPort(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) return fallback;
  return parsed;
}

function readSeconds(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return Math.round(parsed);
}

function readSessionHours(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 24) return 8;
  return parsed;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';

const configuredSecret = process.env.JWT_SECRET?.trim() ?? '';
if (!configuredSecret && isProduction) {
  throw new Error('JWT_SECRET must be set in production.');
}

export const env = {
  nodeEnv,
  isProduction,
  port: readPort(process.env.PORT, 4000),
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL?.trim() ?? '',
  jwtSecret: configuredSecret || 'goldenhour-development-only-secret',
  cookieName: process.env.SESSION_COOKIE_NAME?.trim() || 'gh_session',
  sessionHours: readSessionHours(process.env.SESSION_HOURS),
  serviceName: 'goldenhour-api',
  version: '0.14.0',

  // Dispatch routing and geocoding. OSRM and Nominatim are keyless public
  // services; TomTom is used for traffic-aware routes only when a key is set.
  routingEnabled: process.env.ROUTING_ENABLED !== 'false',
  routingBaseUrl:
    process.env.ROUTING_BASE_URL?.trim() || 'https://router.project-osrm.org',
  tomtomApiKey: process.env.TOMTOM_API_KEY?.trim() ?? '',
  geocoderBaseUrl:
    process.env.GEOCODER_BASE_URL?.trim() || 'https://nominatim.openstreetmap.org',

  // Multi-process change notifications share PostgreSQL LISTEN/NOTIFY. Set
  // REALTIME_ADAPTER=memory to force the single-process adapter.
  realtimeAdapter: process.env.REALTIME_ADAPTER?.trim().toLowerCase() === 'memory'
    ? ('memory' as const)
    : ('postgres' as const),

  // Offer lifecycle. A hospital has this long to accept before the reserved
  // ambulance and bed are released and the call moves on.
  offerTtlSeconds: readSeconds(process.env.OFFER_TTL_SECONDS, 240, 30, 3600),
  // Reminder (email/SMS again) when this much of the offer window is left.
  offerReminderSeconds: readSeconds(
    process.env.OFFER_REMINDER_SECONDS,
    60,
    10,
    1800,
  ),
  // How often the background sweeper looks for reminders, expiries and old
  // delivery records.
  alertSweepSeconds: readSeconds(process.env.ALERT_SWEEP_SECONDS, 15, 5, 300),
  // Delivery records are kept this long, then pruned by the same sweeper.
  alertRetentionDays: readSeconds(process.env.ALERT_RETENTION_DAYS, 90, 7, 3650),
} as const;

export type Env = typeof env;

/**
 * Automatic dispatch is the default. A deployment that wants every call to
 * wait for a human dispatcher can set AUTO_DISPATCH_ENABLED=false; the same
 * switch lets the API test suite exercise the manual dispatch desk without
 * intake quietly consuming the fleet.
 *
 * Read at call time (not captured in `env`) so tests can flip it per case.
 */
export function autoDispatchEnabled(): boolean {
  return process.env.AUTO_DISPATCH_ENABLED !== 'false';
}
