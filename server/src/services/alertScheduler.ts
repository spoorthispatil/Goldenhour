import { AlertKind, HospitalDecision } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { emitRealtime } from '../realtime/realtime';
import { expireHospitalOffer } from './assignmentService';
import { autoDispatchRequest } from './autoDispatchService';
import { notifyHospitalOfIncoming } from '../notifications/hospitalAlerts';

/**
 * Background offer lifecycle.
 *
 * Two things must happen without anyone clicking: a hospital gets a reminder
 * shortly before its offer expires, and an offer nobody answered is released so
 * the reserved bed and crew are not held hostage. Both run here on one timer
 * alongside the delivery-record retention prune.
 *
 * The sweeper is deliberately small and idempotent: each pass re-reads pending
 * offers, and every transition it performs is guarded by a row lock inside the
 * assignment service, so two API processes sweeping at once cannot expire the
 * same offer twice.
 */

const SWEEPER_ACTOR = { userId: 'alert-sweeper', name: 'Offer deadline' };

let timer: NodeJS.Timeout | null = null;
let running = false;

async function remindExpiringOffers(): Promise<number> {
  const now = new Date();
  const reminderCutoff = new Date(now.getTime() + env.offerReminderSeconds * 1000);

  const due = await prisma.assignment.findMany({
    where: {
      closedAt: null,
      pickupAt: null,
      hospitalDecision: HospitalDecision.PENDING,
      offerRemindedAt: null,
      offerExpiresAt: { gt: now, lte: reminderCutoff },
    },
    select: { assignmentId: true, requestId: true, hospitalId: true },
    take: 20,
  });

  let sent = 0;
  for (const offer of due) {
    // Claim the reminder first: two processes must not both send it.
    const claimed = await prisma.assignment.updateMany({
      where: {
        assignmentId: offer.assignmentId,
        offerRemindedAt: null,
        closedAt: null,
        hospitalDecision: HospitalDecision.PENDING,
      },
      data: { offerRemindedAt: now },
    });
    if (claimed.count === 0) continue;
    sent += 1;
    void notifyHospitalOfIncoming(offer.assignmentId, AlertKind.REMINDER).catch((error: unknown) => {
      console.error(
        `[alert-sweeper] ${offer.requestId} reminder failed:`,
        error instanceof Error ? error.message : error,
      );
    });
    emitRealtime({
      entity: 'assignment',
      action: 'updated',
      requestId: offer.requestId,
      assignmentId: offer.assignmentId,
      hospitalId: offer.hospitalId,
    });
  }
  return sent;
}

async function expireOverdueOffers(): Promise<number> {
  const overdue = await prisma.assignment.findMany({
    where: {
      closedAt: null,
      pickupAt: null,
      hospitalDecision: HospitalDecision.PENDING,
      offerExpiresAt: { lte: new Date() },
    },
    select: { assignmentId: true },
    take: 20,
  });

  let expired = 0;
  for (const offer of overdue) {
    let result;
    try {
      result = await expireHospitalOffer(offer.assignmentId, SWEEPER_ACTOR);
    } catch (error) {
      console.error(
        `[alert-sweeper] could not expire ${offer.assignmentId}:`,
        error instanceof Error ? error.message : error,
      );
      continue;
    }
    if (!result) continue;
    expired += 1;

    emitRealtime({
      entity: 'assignment',
      action: 'closed',
      requestId: result.requestId,
      assignmentId: result.assignmentId,
      hospitalId: result.hospitalId,
    });
    emitRealtime({ entity: 'case', action: 'updated', requestId: result.requestId });
    emitRealtime({ entity: 'emergency', action: 'updated', requestId: result.requestId });
    emitRealtime({ entity: 'hospital', action: 'updated', hospitalId: result.hospitalId });

    // Offer the call to the next hospital straight away; the decline table
    // keeps the timed-out hospital out of the search.
    try {
      await autoDispatchRequest(result.requestId, {
        excludeHospitalIds: [result.hospitalId],
        actor: SWEEPER_ACTOR,
      });
    } catch (error) {
      console.error(
        `[alert-sweeper] re-dispatch of ${result.requestId} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return expired;
}

async function pruneOldDeliveries(): Promise<number> {
  const cutoff = new Date(Date.now() - env.alertRetentionDays * 24 * 60 * 60 * 1000);
  const deleted = await prisma.hospitalAlertDelivery.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return deleted.count;
}

export async function sweepOffers(): Promise<{
  reminded: number;
  expired: number;
  pruned: number;
}> {
  const reminded = await remindExpiringOffers();
  const expired = await expireOverdueOffers();
  const pruned = await pruneOldDeliveries();
  if (reminded > 0 || expired > 0) {
    console.log(
      `[alert-sweeper] reminded ${reminded} offer(s), expired ${expired} offer(s), pruned ${pruned} record(s)`,
    );
  }
  return { reminded, expired, pruned };
}

/** Runs one pass; overlapping ticks are skipped rather than queued. */
async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await sweepOffers();
  } catch (error) {
    console.error(
      '[alert-sweeper] sweep failed:',
      error instanceof Error ? error.message : error,
    );
  } finally {
    running = false;
  }
}

export function startAlertScheduler(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), env.alertSweepSeconds * 1000);
  timer.unref();
  console.log(
    `[alert-sweeper] every ${env.alertSweepSeconds}s | offer window ${env.offerTtlSeconds}s | reminder ${env.offerReminderSeconds}s before deadline`,
  );
  // Run once at boot so offers that expired while the API was down are cleared.
  void tick();
}

export function stopAlertScheduler(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
