-- Offers created before the deadline existed still hold a bed and a crew. Give
-- them a fresh window from now rather than expiring them retroactively, so the
-- sweeper manages them like any other open offer from here on.
UPDATE "assignment"
SET "offer_expires_at" = CURRENT_TIMESTAMP + INTERVAL '240 seconds'
WHERE "closed_at" IS NULL
  AND "hospital_decision" = 'PENDING'
  AND "offer_expires_at" IS NULL;
