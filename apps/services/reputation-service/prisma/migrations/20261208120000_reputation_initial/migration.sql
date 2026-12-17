CREATE TYPE tipo_movimiento AS ENUM ('participacion', 'cancelacion_tardia', 'inasistencia', 'correccion');
CREATE TABLE saldo_reputacion (
  id_usuario UUID PRIMARY KEY,
  puntos INTEGER NOT NULL DEFAULT 0 CHECK (puntos >= 0),
  estrellas DECIMAL(3,1) NOT NULL DEFAULT 5.0 CHECK (estrellas >= 0 AND estrellas <= 5),
  version INTEGER NOT NULL DEFAULT 1,
  actualizado_en TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE movimiento_reputacion (
  id_movimiento UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_usuario UUID NOT NULL REFERENCES saldo_reputacion(id_usuario) ON DELETE RESTRICT,
  evento_id VARCHAR(180) NOT NULL UNIQUE,
  tipo tipo_movimiento NOT NULL,
  puntos_delta INTEGER NOT NULL,
  estrellas_delta DECIMAL(3,1) NOT NULL,
  puntos_despues INTEGER NOT NULL CHECK (puntos_despues >= 0),
  estrellas_despues DECIMAL(3,1) NOT NULL CHECK (estrellas_despues >= 0 AND estrellas_despues <= 5),
  motivo VARCHAR(500),
  creado_en TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX movimiento_reputacion_usuario_fecha_idx ON movimiento_reputacion(id_usuario, creado_en);
CREATE TABLE outbox_evento (
  id_evento UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clave VARCHAR(180) NOT NULL UNIQUE,
  tipo VARCHAR(100) NOT NULL,
  id_agregado UUID NOT NULL,
  payload JSONB NOT NULL,
  creado_en TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
