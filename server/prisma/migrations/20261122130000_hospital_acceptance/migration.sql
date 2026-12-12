-- A dispatcher assignment is now an offer the receiving hospital accepts or
-- declines. Existing episodes were created before this workflow, so they are
-- marked accepted instead of suddenly appearing as pending offers.
CREATE TYPE "HospitalDecision" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

ALTER TABLE "assignment"
  ADD COLUMN "hospital_decision" "HospitalDecision" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "hospital_decided_at" TIMESTAMP(3),
  ADD COLUMN "hospital_decision_note" VARCHAR(300);

UPDATE "assignment" SET "hospital_decision" = 'ACCEPTED';

ALTER TYPE "CaseEventType" ADD VALUE IF NOT EXISTS 'HOSPITAL_ACCEPTED';
ALTER TYPE "CaseEventType" ADD VALUE IF NOT EXISTS 'HOSPITAL_DECLINED';
