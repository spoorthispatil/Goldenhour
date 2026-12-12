-- Fleet management, case history, account lifecycle and scalable realtime.

-- ---------------------------------------------------------------------------
-- Account lifecycle
-- ---------------------------------------------------------------------------
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "AuthTokenPurpose" AS ENUM ('PASSWORD_RESET', 'EMAIL_VERIFICATION');

ALTER TABLE "users" ADD COLUMN "full_name" VARCHAR(100);
ALTER TABLE "users" ADD COLUMN "email" VARCHAR(160);
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "users" ADD COLUMN "approved_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "approved_by" VARCHAR(20);
ALTER TABLE "users" ADD COLUMN "rejected_reason" VARCHAR(300);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE TABLE "auth_token" (
  "token_id" TEXT NOT NULL,
  "user_id" VARCHAR(20) NOT NULL,
  "purpose" "AuthTokenPurpose" NOT NULL,
  "token_hash" VARCHAR(64) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "used_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_token_pkey" PRIMARY KEY ("token_id")
);
CREATE UNIQUE INDEX "auth_token_token_hash_key" ON "auth_token"("token_hash");
CREATE INDEX "auth_token_user_id_purpose_idx" ON "auth_token"("user_id", "purpose");
ALTER TABLE "auth_token" ADD CONSTRAINT "auth_token_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Fleet
-- ---------------------------------------------------------------------------
ALTER TABLE "ambulance" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ambulance" ADD COLUMN "driver_name" VARCHAR(100);
ALTER TABLE "ambulance" ADD COLUMN "driver_phone" VARCHAR(20);
ALTER TABLE "ambulance" ADD COLUMN "paramedic_name" VARCHAR(100);
ALTER TABLE "ambulance" ADD COLUMN "paramedic_phone" VARCHAR(20);
ALTER TABLE "ambulance" ADD COLUMN "location_updated_at" TIMESTAMP(3);

-- ---------------------------------------------------------------------------
-- Case management
-- ---------------------------------------------------------------------------
CREATE TYPE "CaseOutcome" AS ENUM (
  'TREATED_DISCHARGED',
  'ADMITTED',
  'TRANSFERRED',
  'DECEASED',
  'CANCELLED'
);
CREATE TYPE "CaseEventType" AS ENUM (
  'CREATED',
  'ASSIGNED',
  'REASSIGNED',
  'CLOSED',
  'REOPENED',
  'OUTCOME_RECORDED'
);

ALTER TABLE "emergency_request" ADD COLUMN "outcome" "CaseOutcome";
ALTER TABLE "emergency_request" ADD COLUMN "outcome_notes" VARCHAR(300);
ALTER TABLE "emergency_request" ADD COLUMN "reopened_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "assignment" ADD COLUMN "closed_reason" VARCHAR(20);
ALTER TABLE "assignment" ADD COLUMN "reassigned_from_id" VARCHAR(64);
ALTER TABLE "assignment" ADD COLUMN "outcome" "CaseOutcome";
ALTER TABLE "assignment" ADD COLUMN "outcome_notes" VARCHAR(300);

-- A case may now have several assignment episodes, but only one open one.
DROP INDEX IF EXISTS "assignment_request_id_key";
CREATE UNIQUE INDEX "assignment_one_open_per_request"
  ON "assignment"("request_id") WHERE "closed_at" IS NULL;
CREATE INDEX "assignment_request_id_closed_at_idx"
  ON "assignment"("request_id", "closed_at");

CREATE TABLE "case_event" (
  "event_id" TEXT NOT NULL,
  "request_id" VARCHAR(20) NOT NULL,
  "actor_user_id" VARCHAR(20),
  "actor_name" VARCHAR(100) NOT NULL,
  "type" "CaseEventType" NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "message" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "case_event_pkey" PRIMARY KEY ("event_id")
);
CREATE INDEX "case_event_request_id_created_at_idx" ON "case_event"("request_id", "created_at");
CREATE INDEX "case_event_created_at_idx" ON "case_event"("created_at");
ALTER TABLE "case_event" ADD CONSTRAINT "case_event_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "emergency_request"("request_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Scalable Socket.IO adapter (multi-process, uses the existing PostgreSQL)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "socket_io_attachments" (
  "id" BIGSERIAL UNIQUE,
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "payload" BYTEA
);
