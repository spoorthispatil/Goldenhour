-- Blood support: hospital blood-bank directory with SMS outreach, and
-- hospital-wide blood shortage alerts that patients can answer with "on my way".
-- Purely additive: campaign notifications simply gain an optional blood-request link.

-- CreateEnum
CREATE TYPE "BloodRequestStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "DonorResponseStatus" AS ENUM ('ON_MY_WAY', 'CANCELLED');

-- CreateTable
CREATE TABLE "blood_bank" (
    "blood_bank_id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "address" VARCHAR(200) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "notes" VARCHAR(300),
    "created_by_hospital_id" VARCHAR(20),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blood_bank_pkey" PRIMARY KEY ("blood_bank_id")
);

CREATE TABLE "blood_bank_outreach" (
    "outreach_id" TEXT NOT NULL,
    "hospital_id" VARCHAR(20) NOT NULL,
    "blood_bank_id" TEXT NOT NULL,
    "blood_group" VARCHAR(3) NOT NULL,
    "units_needed" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blood_bank_outreach_pkey" PRIMARY KEY ("outreach_id")
);

CREATE TABLE "blood_request" (
    "blood_request_id" TEXT NOT NULL,
    "hospital_id" VARCHAR(20) NOT NULL,
    "created_by" VARCHAR(20) NOT NULL,
    "blood_group" VARCHAR(3) NOT NULL,
    "units_needed" INTEGER NOT NULL,
    "note" VARCHAR(300),
    "status" "BloodRequestStatus" NOT NULL DEFAULT 'OPEN',
    "channels" "NotificationChannel"[] NOT NULL DEFAULT ARRAY[]::"NotificationChannel"[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "blood_request_pkey" PRIMARY KEY ("blood_request_id")
);

CREATE TABLE "blood_request_response" (
    "blood_request_id" TEXT NOT NULL,
    "patient_id" VARCHAR(20) NOT NULL,
    "status" "DonorResponseStatus" NOT NULL DEFAULT 'ON_MY_WAY',
    "note" VARCHAR(300),
    "responded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blood_request_response_pkey" PRIMARY KEY ("blood_request_id", "patient_id")
);

-- AlterTable: a notification now belongs to a campaign or a blood request.
ALTER TABLE "notification" ALTER COLUMN "campaign_id" DROP NOT NULL;
ALTER TABLE "notification" ADD COLUMN "blood_request_id" TEXT;

-- CreateIndex
CREATE INDEX "blood_bank_city_idx" ON "blood_bank"("city");
CREATE INDEX "blood_bank_outreach_hospital_id_created_at_idx" ON "blood_bank_outreach"("hospital_id", "created_at");
CREATE INDEX "blood_request_hospital_id_status_idx" ON "blood_request"("hospital_id", "status");
CREATE INDEX "blood_request_status_created_at_idx" ON "blood_request"("status", "created_at");
CREATE INDEX "blood_request_response_patient_id_idx" ON "blood_request_response"("patient_id");
CREATE UNIQUE INDEX "notification_blood_request_id_patient_id_channel_key" ON "notification"("blood_request_id", "patient_id", "channel");
CREATE INDEX "notification_blood_request_id_status_idx" ON "notification"("blood_request_id", "status");

-- AddForeignKey
ALTER TABLE "blood_bank_outreach" ADD CONSTRAINT "blood_bank_outreach_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blood_bank_outreach" ADD CONSTRAINT "blood_bank_outreach_blood_bank_id_fkey" FOREIGN KEY ("blood_bank_id") REFERENCES "blood_bank"("blood_bank_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blood_request" ADD CONSTRAINT "blood_request_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "blood_request_response" ADD CONSTRAINT "blood_request_response_blood_request_id_fkey" FOREIGN KEY ("blood_request_id") REFERENCES "blood_request"("blood_request_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blood_request_response" ADD CONSTRAINT "blood_request_response_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("patient_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification" ADD CONSTRAINT "notification_blood_request_id_fkey" FOREIGN KEY ("blood_request_id") REFERENCES "blood_request"("blood_request_id") ON DELETE CASCADE ON UPDATE CASCADE;
