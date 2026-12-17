CREATE TABLE codigo_qr_asistencia (
  id_codigo UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_actividad UUID NOT NULL,
  hito hito_asistencia NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  emitido_por UUID NOT NULL,
  emitido_en TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  vence_en TIMESTAMPTZ(3) NOT NULL,
  revocado_en TIMESTAMPTZ(3),
  CONSTRAINT codigo_qr_asistencia_actividad_fk FOREIGN KEY (id_actividad)
    REFERENCES actividad(id_actividad) ON DELETE RESTRICT,
  CONSTRAINT codigo_qr_asistencia_emisor_fk FOREIGN KEY (emitido_por)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT codigo_qr_asistencia_ventana_ck CHECK (vence_en > emitido_en)
);
CREATE INDEX codigo_qr_asistencia_actividad_hito_vence_idx
  ON codigo_qr_asistencia(id_actividad, hito, vence_en);

CREATE TABLE registro_qr_asistencia (
  id_registro UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_actividad UUID NOT NULL,
  id_usuario UUID NOT NULL,
  hito hito_asistencia NOT NULL,
  distancia_m DOUBLE PRECISION NOT NULL,
  precision_m DOUBLE PRECISION NOT NULL,
  registrado_en TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  CONSTRAINT registro_qr_asistencia_actividad_fk FOREIGN KEY (id_actividad)
    REFERENCES actividad(id_actividad) ON DELETE RESTRICT,
  CONSTRAINT registro_qr_asistencia_usuario_fk FOREIGN KEY (id_usuario)
    REFERENCES usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT registro_qr_asistencia_unico_hito UNIQUE (id_actividad, id_usuario, hito),
  CONSTRAINT registro_qr_asistencia_distancia_ck CHECK (distancia_m BETWEEN 0 AND 100),
  CONSTRAINT registro_qr_asistencia_precision_ck CHECK (precision_m BETWEEN 0 AND 50)
);
CREATE INDEX registro_qr_asistencia_actividad_hito_idx
  ON registro_qr_asistencia(id_actividad, hito);
