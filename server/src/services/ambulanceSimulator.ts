import { HospitalDecision } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { emitRealtime } from '../realtime/realtime';
import { estimateRoute } from './routingService';

/**
 * Demo ambulance simulator.
 *
 * Real crews would report GPS from a device. For demonstrations there is no
 * device, so this background timer plays the crew: once a hospital has
 * ACCEPTED an assignment, the ambulance drives along the road route to the
 * patient. When the dispatcher presses "Patient picked up" it drives on to the
 * hospital and stops at the door. Every tick writes the ambulance's position,
 * so the patient, hospital and dispatcher maps, the ETA and the distance all
 * move exactly as they would with live GPS.
 *
 * Settings (all optional, read from .env):
 *   AMBULANCE_SIMULATION  on | off   (default: on, except in production)
 *   SIM_SPEED_KMH         5 - 200    (default: 60)
 */

interface Point {
  lat: number;
  lon: number;
}

interface Leg {
  key: string;
  points: Point[];
  cumulative: number[];
  total: number;
  travelled: number;
  arrived: boolean;
}

const TICK_MS = 2000;
const ARRIVE_METRES = 20;
const EARTH_RADIUS_M = 6_371_000;

const legs = new Map<string, Leg>();
let timer: NodeJS.Timeout | null = null;
let running = false;
let lastError = '';

export function simulationEnabled(): boolean {
  const flag = process.env.AMBULANCE_SIMULATION?.trim().toLowerCase();
  if (flag === 'off' || flag === 'false' || flag === '0') return false;
  if (flag === 'on' || flag === 'true' || flag === '1') return true;
  return !env.isProduction && process.env.NODE_ENV !== 'test';
}

function speedKmh(): number {
  const value = Number(process.env.SIM_SPEED_KMH);
  return Number.isFinite(value) && value >= 5 && value <= 200 ? value : 60;
}

function metres(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function buildLeg(key: string, from: Point, to: Point): Promise<Leg> {
  const route = await estimateRoute(from, to);
  const points: Point[] = [from, ...route.geometry, to];
  const cumulative = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(cumulative[i - 1]! + metres(points[i - 1]!, points[i]!));
  }
  return { key, points, cumulative, total: cumulative[cumulative.length - 1]!, travelled: 0, arrived: false };
}

function positionAt(leg: Leg, distance: number): Point {
  if (distance >= leg.total) return leg.points[leg.points.length - 1]!;
  let index = 1;
  while (index < leg.cumulative.length - 1 && leg.cumulative[index]! < distance) index += 1;
  const start = leg.cumulative[index - 1]!;
  const span = leg.cumulative[index]! - start;
  const t = span > 0 ? (distance - start) / span : 0;
  const a = leg.points[index - 1]!;
  const b = leg.points[index]!;
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const stepMetres = ((speedKmh() * 1000) / 3600) * (TICK_MS / 1000);
    const rows = await prisma.assignment.findMany({
      where: { closedAt: null, hospitalDecision: HospitalDecision.ACCEPTED },
      include: {
        ambulance: true,
        hospital: true,
        request: { select: { requestId: true, lat: true, lon: true } },
      },
    });

    const live = new Set<string>();
    for (const row of rows) {
      const ambulanceId = row.ambulanceId;
      live.add(ambulanceId);

      const toHospital = Boolean(row.pickupAt);
      const key = `${row.assignmentId}:${toHospital ? 'HOSPITAL' : 'PATIENT'}`;
      const destination: Point = toHospital
        ? { lat: row.hospital.lat, lon: row.hospital.lon }
        : { lat: row.request.lat, lon: row.request.lon };

      let leg = legs.get(ambulanceId);
      if (!leg || leg.key !== key) {
        leg = await buildLeg(key, { lat: row.ambulance.lat, lon: row.ambulance.lon }, destination);
        legs.set(ambulanceId, leg);
      }
      if (leg.arrived) continue;

      leg.travelled = Math.min(leg.total, leg.travelled + stepMetres);
      const position = positionAt(leg, leg.travelled);
      await prisma.ambulance.update({
        where: { ambulanceId },
        data: { lat: position.lat, lon: position.lon, locationUpdatedAt: new Date() },
      });

      if (leg.total - leg.travelled <= ARRIVE_METRES) {
        leg.arrived = true;
        emitRealtime({ entity: 'ambulance', action: 'updated', ambulanceId, requestId: row.requestId });
      }
    }

    for (const id of [...legs.keys()]) {
      if (!live.has(id)) legs.delete(id);
    }
    lastError = '';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== lastError) {
      lastError = message;
      console.error('[sim] ambulance simulation tick failed:', message);
    }
  } finally {
    running = false;
  }
}

export function startAmbulanceSimulator(): void {
  if (timer || !simulationEnabled()) return;
  timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();
  console.log(
    `[sim] ambulance simulation on: ${speedKmh()} km/h, position update every ${TICK_MS / 1000}s (AMBULANCE_SIMULATION=off to disable)`,
  );
}

export function stopAmbulanceSimulator(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  legs.clear();
}
