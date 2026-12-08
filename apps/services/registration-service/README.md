# registration-service

Servicio dueño de las inscripciones, la reserva de cupos y su outbox. Usa una base PostgreSQL lógica propia; las actividades y la elegibilidad de usuarios se guardan como proyecciones versionadas, sin FK a bases de otros servicios.

## Ejecución local

Configurar en la raíz del monorepo:

```env
REGISTRATION_DATABASE_URL=postgresql://minka:change-me@localhost:5432/minka_registration?schema=public
REGISTRATION_SERVICE_TOKEN=un-token-local-compartido-con-el-gateway
```

El script de inicialización crea `minka_registration` en un volumen nuevo. Si el volumen de PostgreSQL ya existía antes de añadir el servicio, crear esa base una vez (por ejemplo, con `CREATE DATABASE minka_registration;` desde `psql`) y luego ejecutar:

```bash
npm run db:registration:generate
npm run db:registration:migrate
npm run start:registration
```

La aplicación escucha en `http://localhost:3011/api/v1`. Con Docker Compose, este servicio está bajo el perfil `services` y se levanta con `docker compose --profile services up registration-service`.

## Endpoints

Todos los endpoints excepto salud requieren `x-minka-internal-token`. Los endpoints de inscripción también requieren `x-minka-user-id`, que debe ser inyectado por el gateway después de autenticar al usuario; nunca debe aceptarse directamente del navegador.

- `GET /api/v1/health`
- `POST /api/v1/activities/:activityId/registrations`
- `GET /api/v1/registrations/me`
- `DELETE /api/v1/registrations/:registrationId`
- `PUT /api/v1/internal/activities/:id/capacity`
- `PUT /api/v1/internal/accounts/:id/eligibility`

Ejemplo de proyección de capacidad:

```json
{
  "titulo": "Limpieza del parque",
  "inicio": "2026-12-20T14:00:00.000Z",
  "cupo_maximo": 20,
  "publicada": true,
  "version": 1
}
```

Las proyecciones se aceptan solo con una versión superior a la persistida. La reserva bloquea la fila de capacidad de la actividad dentro de una transacción antes de contar cupos, para evitar sobreventa. La cancelación registra si ocurrió dentro de las 24 horas previas; no modifica reputación desde este servicio. Cuando identidad informa una suspensión, las inscripciones quedan provisionales y conservan el cupo hasta T−24 h; un procesador del servicio las libera si la cuenta sigue suspendida.

Las operaciones de inscripción/cancelación y suspensión escriben eventos en `outbox_evento` dentro de la misma transacción. Este primer incremento no contiene aún un publicador RabbitMQ ni consumidores de notificaciones/reputación; la integración de transporte queda para la infraestructura compartida del sprint.
