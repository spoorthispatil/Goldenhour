-- Real incoming-patient alerts for hospitals.
ALTER TABLE "hospital"
  ADD COLUMN "alert_email" VARCHAR(160),
  ADD COLUMN "alert_phone" VARCHAR(20);
