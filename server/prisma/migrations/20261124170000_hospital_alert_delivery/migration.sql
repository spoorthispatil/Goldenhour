-- Delivery records for real hospital alerts. The send itself is asynchronous so
-- a slow provider can never delay the patient's emergency call.
CREATE TABLE "hospital_alert_delivery" (
  "alert_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "hospital_id" VARCHAR(20) NOT NULL,
  "assignment_id" TEXT NOT NULL,
  "request_id" VARCHAR(20) NOT NULL,
  "channel" "NotificationChannel" NOT NULL,
  "destination" VARCHAR(160),
  "provider" VARCHAR(40) NOT NULL,
  "status" "NotificationStatus" NOT NULL,
  "detail" TEXT,
  "sent_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "hospital_alert_delivery_pkey" PRIMARY KEY ("alert_id")
);

CREATE INDEX "hospital_alert_delivery_hospital_id_created_at_idx"
  ON "hospital_alert_delivery"("hospital_id", "created_at");
CREATE INDEX "hospital_alert_delivery_assignment_id_idx"
  ON "hospital_alert_delivery"("assignment_id");

ALTER TABLE "hospital_alert_delivery"
  ADD CONSTRAINT "hospital_alert_delivery_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hospital_alert_delivery"
  ADD CONSTRAINT "hospital_alert_delivery_assignment_id_fkey"
  FOREIGN KEY ("assignment_id") REFERENCES "assignment"("assignment_id")
  ON DELETE CASCADE ON UPDATE CASCADE;
