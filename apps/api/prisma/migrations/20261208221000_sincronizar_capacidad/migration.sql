ALTER TABLE "actividad"
  ADD COLUMN "version_sync_inscripciones" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reclamo_sync_inscripciones" UUID,
  ADD COLUMN "vence_sync_inscripciones" TIMESTAMPTZ(3),
  ADD COLUMN "proximo_sync_inscripciones" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
