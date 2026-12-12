-- Two-phase ambulance tracking: to the patient, then to the hospital.
ALTER TABLE "assignment"
  ADD COLUMN "pickup_at" TIMESTAMP(3);

ALTER TYPE "CaseEventType" ADD VALUE IF NOT EXISTS 'PICKED_UP';
