ALTER TABLE "elegibilidad_usuario_proyeccion" ADD COLUMN "estado_desde" TIMESTAMPTZ(3);
ALTER TABLE "inscripcion" ADD COLUMN "suspension_version" INTEGER,
  ADD COLUMN "suspension_desde" TIMESTAMPTZ(3),
  ADD COLUMN "penalizacion_confirmada_en" TIMESTAMPTZ(3),
  ADD COLUMN "id_movimiento_penalizacion" UUID;
ALTER TABLE "outbox_evento" ADD COLUMN "reintentar_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "intentos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "ultimo_error" VARCHAR(100),
  ADD COLUMN "secuencia" BIGSERIAL;
CREATE UNIQUE INDEX "outbox_evento_secuencia_key" ON "outbox_evento"("secuencia");
