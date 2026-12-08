CREATE TYPE "estado_inscripcion" AS ENUM (
  'activa',
  'pendiente_suspension',
  'cancelada_ciudadano',
  'cancelada_suspension',
  'cancelada_actividad'
);

CREATE TABLE "actividad_proyeccion" (
  "id_actividad" UUID NOT NULL,
  "titulo" VARCHAR(180) NOT NULL,
  "inicio" TIMESTAMPTZ(3) NOT NULL,
  "cupo_maximo" INTEGER NOT NULL,
  "publicada" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL,
  "actualizada_en" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "actividad_proyeccion_pkey" PRIMARY KEY ("id_actividad")
);

CREATE TABLE "elegibilidad_usuario_proyeccion" (
  "id_usuario" UUID NOT NULL,
  "cuenta_activa" BOOLEAN NOT NULL,
  "perfil_completo" BOOLEAN NOT NULL,
  "mayor_edad" BOOLEAN NOT NULL,
  "version" INTEGER NOT NULL,
  "actualizada_en" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "elegibilidad_usuario_proyeccion_pkey" PRIMARY KEY ("id_usuario")
);

CREATE TABLE "inscripcion" (
  "id_inscripcion" UUID NOT NULL,
  "id_usuario" UUID NOT NULL,
  "id_actividad" UUID NOT NULL,
  "estado" "estado_inscripcion" NOT NULL DEFAULT 'activa',
  "inscrita_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelada_en" TIMESTAMPTZ(3),
  "motivo_cancelacion" VARCHAR(255),
  "penalizacion_pendiente" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "inscripcion_pkey" PRIMARY KEY ("id_inscripcion"),
  CONSTRAINT "inscripcion_id_actividad_fkey" FOREIGN KEY ("id_actividad") REFERENCES "actividad_proyeccion"("id_actividad") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "outbox_evento" (
  "id_evento" UUID NOT NULL,
  "evento_clave" VARCHAR(180) NOT NULL,
  "tipo_evento" VARCHAR(100) NOT NULL,
  "id_agregado" UUID NOT NULL,
  "payload_json" JSONB NOT NULL,
  "ocurrido_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publicado_en" TIMESTAMPTZ(3),
  CONSTRAINT "outbox_evento_pkey" PRIMARY KEY ("id_evento")
);

CREATE UNIQUE INDEX "inscripcion_id_usuario_id_actividad_key" ON "inscripcion"("id_usuario", "id_actividad");
CREATE INDEX "inscripcion_id_actividad_estado_idx" ON "inscripcion"("id_actividad", "estado");
CREATE INDEX "inscripcion_id_usuario_inscrita_en_idx" ON "inscripcion"("id_usuario", "inscrita_en");
CREATE UNIQUE INDEX "outbox_evento_evento_clave_key" ON "outbox_evento"("evento_clave");
CREATE INDEX "outbox_evento_publicado_en_ocurrido_en_idx" ON "outbox_evento"("publicado_en", "ocurrido_en");
