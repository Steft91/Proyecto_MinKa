CREATE TYPE hito_asistencia AS ENUM ('entrada', 'salida');
CREATE TYPE estado_excepcion_asistencia AS ENUM ('pendiente', 'aprobada', 'rechazada');

CREATE TABLE sesion_asistencia (
  id_sesion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_actividad UUID NOT NULL UNIQUE,
  abierta_en TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  cerrada_en TIMESTAMPTZ(3),
  abierta_por UUID NOT NULL,
  CONSTRAINT sesion_asistencia_actividad_fk FOREIGN KEY (id_actividad)
    REFERENCES actividad(id_actividad) ON DELETE RESTRICT,
  CONSTRAINT sesion_asistencia_usuario_fk FOREIGN KEY (abierta_por)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT sesion_asistencia_cierre_ck CHECK (cerrada_en IS NULL OR cerrada_en >= abierta_en)
);

CREATE TABLE excepcion_asistencia (
  id_excepcion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_actividad UUID NOT NULL,
  id_usuario UUID NOT NULL,
  hito hito_asistencia NOT NULL,
  estado estado_excepcion_asistencia NOT NULL DEFAULT 'pendiente',
  motivo VARCHAR(500) NOT NULL,
  testigo VARCHAR(120) NOT NULL,
  evidencia VARCHAR(1200) NOT NULL,
  reportada_por UUID NOT NULL,
  resuelta_por UUID,
  decision_motivo VARCHAR(500),
  reportada_en TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  resuelta_en TIMESTAMPTZ(3),
  CONSTRAINT excepcion_asistencia_actividad_fk FOREIGN KEY (id_actividad)
    REFERENCES actividad(id_actividad) ON DELETE RESTRICT,
  CONSTRAINT excepcion_asistencia_usuario_fk FOREIGN KEY (id_usuario)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT excepcion_asistencia_reportante_fk FOREIGN KEY (reportada_por)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT excepcion_asistencia_revisor_fk FOREIGN KEY (resuelta_por)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT excepcion_asistencia_resolucion_ck CHECK (
    (estado = 'pendiente' AND resuelta_por IS NULL AND resuelta_en IS NULL)
    OR (estado <> 'pendiente' AND resuelta_por IS NOT NULL AND resuelta_en IS NOT NULL)
  )
);
CREATE INDEX excepcion_asistencia_estado_fecha_idx ON excepcion_asistencia(estado, reportada_en);
CREATE INDEX excepcion_asistencia_actividad_usuario_idx ON excepcion_asistencia(id_actividad, id_usuario);
CREATE UNIQUE INDEX excepcion_asistencia_hito_activo_idx
  ON excepcion_asistencia(id_actividad, id_usuario, hito)
  WHERE estado IN ('pendiente', 'aprobada');
