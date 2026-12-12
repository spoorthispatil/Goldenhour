-- Alert lifecycle: offers time out instead of blocking a bed forever, failed
-- sends can be retried and recorded per destination, and a hospital that said
-- no is remembered so the queue drain never re-offers to it.

-- 1. Voice is a real escalation channel for CRITICAL offers.
ALTER TYPE "NotificationChannel" ADD VALUE IF NOT EXISTS 'VOICE';

-- 2. What prompted an attempt (first offer, deadline reminder, staff resend).
CREATE TYPE "AlertKind" AS ENUM ('ALERT', 'REMINDER', 'RESEND');

ALTER TABLE "hospital_alert_delivery"
  ADD COLUMN "kind" "AlertKind" NOT NULL DEFAULT 'ALERT',
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1;

-- One row per destination/kind: retries update the attempt counter instead of
-- piling up duplicate rows for the same send.
CREATE UNIQUE INDEX "hospital_alert_delivery_assignment_id_kind_channel_destination_key"
  ON "hospital_alert_delivery"("assignment_id", "kind", "channel", "destination");

-- 3. Per-hospital channel policy and quiet hours.
ALTER TABLE "hospital"
  ADD COLUMN "alert_email_min_severity" "Severity" NOT NULL DEFAULT 'LOW',
  ADD COLUMN "alert_sms_min_severity" "Severity" NOT NULL DEFAULT 'HIGH',
  ADD COLUMN "alert_voice_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "alert_quiet_start" INTEGER,
  ADD COLUMN "alert_quiet_end" INTEGER;

-- 4. Offer deadline on every dispatch episode.
ALTER TABLE "assignment"
  ADD COLUMN "offer_expires_at" TIMESTAMP(3),
  ADD COLUMN "offer_reminded_at" TIMESTAMP(3);

CREATE INDEX "assignment_offer_expires_at_idx" ON "assignment"("offer_expires_at");

-- 5. Mobile number used as the SMS fallback when a hospital has no alert phone.
ALTER TABLE "users" ADD COLUMN "phone" VARCHAR(20);

-- 6. Hospitals that already declined (or let an offer expire) for a call.
CREATE TABLE "request_hospital_decline" (
  "decline_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" VARCHAR(20) NOT NULL,
  "hospital_id" VARCHAR(20) NOT NULL,
  "reason" VARCHAR(20) NOT NULL DEFAULT 'DECLINED',
  "note" VARCHAR(300),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "request_hospital_decline_pkey" PRIMARY KEY ("decline_id")
);

CREATE UNIQUE INDEX "request_hospital_decline_request_id_hospital_id_key"
  ON "request_hospital_decline"("request_id", "hospital_id");
CREATE INDEX "request_hospital_decline_request_id_idx"
  ON "request_hospital_decline"("request_id");

ALTER TABLE "request_hospital_decline"
  ADD CONSTRAINT "request_hospital_decline_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;
