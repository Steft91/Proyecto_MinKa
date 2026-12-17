CREATE TYPE "estado_reasignacion" AS ENUM ('pendiente', 'aceptada', 'rechazada', 'aplicada');

CREATE TABLE "reasignacion_actividad" (
    "id_reasignacion" UUID NOT NULL,
    "id_actividad" UUID NOT NULL,
    "id_organizador_previo" UUID NOT NULL,
    "id_candidato" UUID NOT NULL,
    "id_solicitante" UUID NOT NULL,
    "estado" "estado_reasignacion" NOT NULL DEFAULT 'pendiente',
    "motivo" VARCHAR(255) NOT NULL,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondida_en" TIMESTAMPTZ(3),
    "aplicada_en" TIMESTAMPTZ(3),
    CONSTRAINT "reasignacion_actividad_pkey" PRIMARY KEY ("id_reasignacion")
);

CREATE INDEX "reasignacion_actividad_id_actividad_creada_en_idx" ON "reasignacion_actividad"("id_actividad", "creada_en");
CREATE INDEX "reasignacion_actividad_id_candidato_creada_en_idx" ON "reasignacion_actividad"("id_candidato", "creada_en");

ALTER TABLE "reasignacion_actividad" ADD CONSTRAINT "reasignacion_actividad_id_actividad_fkey"
    FOREIGN KEY ("id_actividad") REFERENCES "actividad"("id_actividad") ON DELETE RESTRICT ON UPDATE CASCADE;
