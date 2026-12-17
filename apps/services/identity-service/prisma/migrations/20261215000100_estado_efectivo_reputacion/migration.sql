ALTER TABLE "usuario" ADD COLUMN "estado_desde" TIMESTAMPTZ(3),
  ADD COLUMN "version_reputacion" INTEGER NOT NULL DEFAULT 0;
UPDATE "usuario" SET "estado_desde" = "actualizado_en";
ALTER TABLE "usuario" ALTER COLUMN "estado_desde" SET NOT NULL, ALTER COLUMN "estado_desde" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "entrega_elegibilidad" ADD COLUMN "estado_desde" TIMESTAMPTZ(3);
UPDATE "entrega_elegibilidad" e SET "estado_desde" = u."estado_desde"
FROM "usuario" u WHERE u."id_usuario" = e."id_usuario" AND u."version" = e."version";
