CREATE TABLE "entrega_elegibilidad" (
  "id_usuario" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "cuenta_activa" BOOLEAN NOT NULL,
  "perfil_completo" BOOLEAN NOT NULL,
  "mayor_edad" BOOLEAN NOT NULL,
  "reintentar_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "entregada_en" TIMESTAMPTZ(3),
  CONSTRAINT "entrega_elegibilidad_pkey" PRIMARY KEY ("id_usuario", "version")
);

CREATE INDEX "entrega_elegibilidad_entregada_en_reintentar_en_idx"
  ON "entrega_elegibilidad"("entregada_en", "reintentar_en");

INSERT INTO "entrega_elegibilidad" ("id_usuario", "version", "cuenta_activa", "perfil_completo", "mayor_edad")
SELECT u.id_usuario, u.version, u.estado = 'activo', u.perfil_completo,
       COALESCE(p.fecha_nacimiento <= ((now() AT TIME ZONE 'UTC')::date - interval '18 years'), false)
FROM "usuario" u JOIN "persona" p ON p.id_persona = u.id_persona;
