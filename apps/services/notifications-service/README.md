# Notifications Service

Servicio NestJS independiente para avisos internos persistentes y entrega de correo por Gmail API. Usa `NOTIFICATIONS_DATABASE_URL`, `NOTIFICATIONS_SERVICE_TOKEN`, `GMAIL_SENDER_EMAIL` y `GMAIL_ACCESS_TOKEN`.

## Desarrollo

Desde la raíz: `npm run start:notifications`, `npm run build:notifications`, `npm run db:notifications:migrate`. En Docker: `docker compose --profile services up --build notifications-service`.

## API interna

Todas las rutas salvo `/api/v1/health` requieren `Authorization: Bearer $NOTIFICATIONS_SERVICE_TOKEN`.

- `POST /api/v1/notifications` recibe `evento_clave`, destinatario (ID y correo), título, mensaje y payload. Crea aviso y correo de forma idempotente por evento.
- `GET /api/v1/notifications/:userId` lista hasta 100 avisos recientes del usuario.
- `PATCH /api/v1/notifications/:userId/:notificationId/read` marca como leído un aviso que pertenece a ese usuario.

Un worker recupera envíos vencidos cada cinco segundos, reclama filas con `FOR UPDATE SKIP LOCKED` y usa espera exponencial si Gmail falla. El aviso interno se conserva aunque Gmail esté caído. El acceso a Gmail necesita un token OAuth vigente; renovar ese token y consumir eventos desde RabbitMQ se conectará en la integración.
