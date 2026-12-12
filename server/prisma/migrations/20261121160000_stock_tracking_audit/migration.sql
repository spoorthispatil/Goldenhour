-- Better stock tracking: per-row safety thresholds, an append-only movement
-- ledger and an audit log of staff edits.

-- Existing rows keep their old hardcoded warning levels as real thresholds.
ALTER TABLE "blood_stock" ADD COLUMN "minimum" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "medicine_stock" ADD COLUMN "minimum" INTEGER NOT NULL DEFAULT 0;

UPDATE "blood_stock"
SET "minimum" = CASE "blood_group"
  WHEN 'O+' THEN 10
  WHEN 'O-' THEN 3
  WHEN 'A+' THEN 8
  WHEN 'A-' THEN 3
  WHEN 'B+' THEN 8
  WHEN 'B-' THEN 3
  WHEN 'AB+' THEN 3
  WHEN 'AB-' THEN 2
  ELSE 0
END;

UPDATE "medicine_stock" SET "minimum" = 10;

CREATE TYPE "StockKind" AS ENUM ('BLOOD', 'MEDICINE');
CREATE TYPE "StockMovementReason" AS ENUM ('RESTOCK', 'USAGE', 'CORRECTION', 'IMPORT', 'REMOVAL');

CREATE TABLE "stock_movement" (
  "movement_id" TEXT NOT NULL,
  "hospital_id" VARCHAR(20) NOT NULL,
  "kind" "StockKind" NOT NULL,
  "item" VARCHAR(80) NOT NULL,
  "previous_units" INTEGER NOT NULL,
  "new_units" INTEGER NOT NULL,
  "delta" INTEGER NOT NULL,
  "reason" "StockMovementReason" NOT NULL,
  "note" VARCHAR(300),
  "actor_user_id" VARCHAR(20) NOT NULL,
  "actor_name" VARCHAR(100) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("movement_id")
);

CREATE TABLE "audit_log" (
  "audit_id" TEXT NOT NULL,
  "hospital_id" VARCHAR(20) NOT NULL,
  "actor_user_id" VARCHAR(20) NOT NULL,
  "actor_name" VARCHAR(100) NOT NULL,
  "action" VARCHAR(40) NOT NULL,
  "entity" VARCHAR(40) NOT NULL,
  "detail" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_log_pkey" PRIMARY KEY ("audit_id")
);

CREATE INDEX "stock_movement_hospital_id_created_at_idx"
  ON "stock_movement"("hospital_id", "created_at");
CREATE INDEX "stock_movement_hospital_id_item_idx"
  ON "stock_movement"("hospital_id", "item");
CREATE INDEX "audit_log_hospital_id_created_at_idx"
  ON "audit_log"("hospital_id", "created_at");

ALTER TABLE "stock_movement"
  ADD CONSTRAINT "stock_movement_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "audit_log"
  ADD CONSTRAINT "audit_log_hospital_id_fkey"
  FOREIGN KEY ("hospital_id") REFERENCES "hospital"("hospital_id")
  ON DELETE CASCADE ON UPDATE CASCADE;
