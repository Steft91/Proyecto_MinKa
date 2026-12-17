CREATE TYPE resultado_finalizacion AS ENUM (
  'participacion_completa',
  'asistencia_sin_actividad',
  'inasistencia_confirmada'
);
ALTER TABLE excepcion_asistencia
  ADD COLUMN resultado_finalizacion resultado_finalizacion;
CREATE INDEX excepcion_asistencia_finalizacion_pendiente_idx
  ON excepcion_asistencia(id_actividad, id_usuario, reportada_en)
  WHERE hito = 'finalizacion' AND estado = 'pendiente';
