ALTER TABLE "actividad"
  ADD COLUMN "reprogramada_en" TIMESTAMPTZ(3),
  ADD COLUMN "horario_anterior_json" JSONB;

WITH "ultima_reprogramacion" AS (
  SELECT DISTINCT ON ("propuesta"."id_propuesta_origen")
    "propuesta"."id_propuesta_origen",
    "reprogramada"."contenido_aprobado_json"
  FROM "propuesta"
  JOIN "actividad" AS "reprogramada"
    ON "reprogramada"."id_propuesta" = "propuesta"."id_propuesta"
  WHERE "propuesta"."id_propuesta_origen" IS NOT NULL
    AND "propuesta"."estado" = 'aprobada'
  ORDER BY "propuesta"."id_propuesta_origen", "propuesta"."actualizada_en" DESC
)
UPDATE "actividad" AS "original"
SET
  "contenido_aprobado_json" = "ultima_reprogramacion"."contenido_aprobado_json",
  "version_publicada" = "original"."version_publicada" + 1,
  "reprogramada_en" = CURRENT_TIMESTAMP,
  "horario_anterior_json" = jsonb_build_object(
    'inicio_previsto', "original"."contenido_aprobado_json" ->> 'inicio_previsto',
    'fin_previsto', "original"."contenido_aprobado_json" ->> 'fin_previsto'
  )
FROM "ultima_reprogramacion"
WHERE "original"."id_propuesta" = "ultima_reprogramacion"."id_propuesta_origen"
  AND "original"."estado" = 'publicada';
