# Reputation Service

Servicio NestJS independiente para saldo, movimientos y penalizaciones de reputación. Usa `REPUTATION_DATABASE_URL`; no consulta las tablas de identidad ni de asistencia.

## Desarrollo

Desde la raíz: `npm run start:reputation`, `npm run build:reputation`, `npm run db:reputation:migrate`. En Docker: `docker compose --profile services up --build reputation-service` (PostgreSQL se inicia como dependencia).

## API interna

Todas las rutas salvo `/api/v1/health` requieren `Authorization: Bearer $REPUTATION_SERVICE_TOKEN`.

- `POST /api/v1/reputation/initialize` `{ "id_usuario": "UUID" }` crea saldo inicial 0 puntos y 5.0 estrellas.
- `GET /api/v1/reputation/:userId` consulta saldo y hasta 50 movimientos recientes.
- `POST /api/v1/reputation/movements` aplica un evento único por `evento_clave`. Participación completa: +10 puntos/+0.5 estrellas; asistencia sin actividad: -2 puntos/0 estrellas; cancelación tardía: 0/-0.5; inasistencia confirmada: -5/-1. Los puntos y estrellas no bajan de cero; estrellas no superan cinco.
- `POST /api/v1/reputation/corrections` aplica corrección con motivo requerido.

El saldo, el libro y `ReputationUpdated.v1` en outbox se escriben en una transacción. La entrega de outbox a RabbitMQ y la suscripción a eventos de asistencia quedan para la integración conjunta.
