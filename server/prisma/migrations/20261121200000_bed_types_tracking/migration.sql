-- Typed bed capacity and an append-only bed tracking ledger.
CREATE TYPE "BedType" AS ENUM (
  'GENERAL',
  'ICU',
  'EMERGENCY',
  'PEDIATRIC',
  'MATERNITY',
  'ISOLATION'
);

CREATE TYPE "BedMovementReason" AS ENUM (
  'ADDED',
  'ADJUSTED',
  'RESERVED',
  'RELEASED',
  'IMPORT'
);

ALTER TABLE "emergency_request"
  ADD COLUMN "bed_type_needed" "BedType" NOT NULL DEFAULT 'GENERAL';

ALTER TABLE "assignment"
  ADD COLUMN "bed_type" "BedType" NOT NULL DEFAULT 'GENERAL';

ALTER TABLE "prebooking"
  ADD COLUMN "bed_type" "BedType" NOT NULL DEFAULT 'GENERAL';

CREATE TABLE "hospital_bed" (
  "hospital_id" VARCHAR(20) NOT NULL,
  "bed_type" "BedType" NOT NULL,
  "total_beds" INTEGER NOT NULL,
  "free_beds" INTEGER NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hospital_bed_pkey" PRIMARY KEY ("hospital_id", "bed_type"),
  CONSTRAINT "hospital_bed_total_check" CHECK ("total_beds" >= 0),
  CONSTRAINT "hospital_bed_free_check" CHECK ("free_beds" >= 0 AND "free_beds" <= "total_beds")
);

CREATE INDEX "hospital_bed_hospital_id_idx" ON "hospital_bed"("hospital_id");

CREATE TABLE "bed_movement" (
  "movement_id" UUID NOT NULL,
  "hospital_id" VARCHAR(20) NOT NULL,
  "bed_type" "BedType" NOT NULL,
  "previous_total" INTEGER NOT NULL,
  "new_total" INTEGER NOT NULL,
  "previous_free" INTEGER NOT NULL,
  "new_free" INTEGER NOT NULL,
  "delta_total" INTEGER NOT NULL,
  "delta_free" INTEGER NOT NULL,
  "reason" "BedMovementReason" NOT NULL,
  "request_id" VARCHAR(20),
  "note" VARCHAR(300),
  "actor_user_id" VARCHAR(20),
  "actor_name" VARCHAR(100) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bed_movement_pkey" PRIMARY KEY ("movement_id")
);

CREATE INDEX "bed_movement_hospital_id_created_at_idx"
  ON "bed_movement"("hospital_id", "created_at");
CREATE INDEX "bed_movement_hospital_id_bed_type_idx"
  ON "bed_movement"("hospital_id", "bed_type");

ALTER TABLE "hospital_bed"
  ADD CONSTRAINT "hospital_bed_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bed_movement"
  ADD CONSTRAINT "bed_movement_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing hospitals keep their current capacity as GENERAL beds.
INSERT INTO "hospital_bed" ("hospital_id", "bed_type", "total_beds", "free_beds", "updated_at")
SELECT "hospital_id", 'GENERAL', "total_beds", "free_beds", CURRENT_TIMESTAMP
FROM "hospital"
ON CONFLICT ("hospital_id", "bed_type") DO NOTHING;
