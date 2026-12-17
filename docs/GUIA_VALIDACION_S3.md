# Guía local de validación del Sprint 3

Ejecuta los comandos desde la raíz del repositorio. Ninguna prueba necesita
credenciales reales de Google, Gemini o Gmail.

## Análisis estático y pruebas del backend

```bash
npm run lint:backend
npm run lint:api:oxlint
npm run test:api
npm run coverage:backend
```

`lint:backend` ejecuta ESLint sobre API, servicios y contratos. `lint:api:oxlint`
conserva además el análisis type-aware que ya tenía la API. `coverage:backend`
ejecuta Vitest con cobertura V8 para las pruebas unitarias de la API.

## Prueba integrada S3 en PostgreSQL aislado

Requiere Docker Compose disponible y el puerto local `55432` libre.

```bash
npm run test:s3:integration
```

El script levanta un PostgreSQL aislado en `127.0.0.1:55432`, prepara cinco
bases `s3_blockers_*`, compila API y microservicios, aplica migraciones y carga
los roles y categorías requeridos por la API antes de correr
`apps/api/test/sprint3-events.integration.mjs`. Usa tokens ficticios,
desactiva Gmail y Gemini, y conserva el volumen Docker para poder revisar la
base después. La variante que también imprime cobertura del test integrado es:

```bash
npm run coverage:s3:integration
```

Para revisar el estado o apagar solo el contenedor de prueba sin borrar datos:

```bash
docker compose -p minka-s3-test -f deploy/docker-compose.s3-test.yml ps
docker compose -p minka-s3-test -f deploy/docker-compose.s3-test.yml down
```

## Frontend y funcionalidades visibles

```bash
npm run build:web
npm run test:web
npm run test:web:e2e
```

`test:web:e2e` prepara primero PostgreSQL aislado, aplica migraciones y carga
roles/categorías sintéticos. Luego Playwright inicia API y Angular según
`apps/web/playwright.config.ts`; Chrome debe estar instalado. Los proveedores
Google, Gemini y Gmail permanecen desactivados, y las pruebas usan identidades
simuladas donde corresponde.

Para la validación **manual con la aplicación abierta**, credenciales renovadas,
cuentas de prueba y los pasos criterio por criterio, consulta
[`GUIA_PRUEBAS_MANUALES_FRONT.md`](GUIA_PRUEBAS_MANUALES_FRONT.md).

En navegador, valida al menos estos recorridos con datos sintéticos:

1. Iniciar sesión y consultar perfil, permisos y reputación.
2. Abrir el catálogo, revisar cupos y reservar una actividad futura.
3. Ver la inscripción en “Mis inscripciones” y cancelar antes del inicio.
4. Mostrar `pendiente_suspension`, liberar la inscripción antes del inicio y
   comprobar que el cupo vuelve a estar disponible sin penalización adicional.
5. Con actividad iniciada, verificar que no aparece la acción de cancelar; la
   API también debe rechazar la solicitud si se envía manualmente.
6. Desde el recorrido de propuestas, crear una propuesta, revisar el resultado
   de Gemini o la derivación a revisión, publicar y comprobar auditoría y aviso
   interno. Gmail real solo se verifica al final con destinatarios autorizados.

## Credenciales

Las pruebas automatizadas utilizan únicamente fixtures y bases locales
aisladas. Para validación manual real de Google, Gemini o Gmail, primero rota
las credenciales que se compartieron en mensajes y carga credenciales nuevas
solo en el `.env` local ignorado por Git. No copies secretos a los archivos de
evidencia ni a las salidas que se suban al repositorio.
