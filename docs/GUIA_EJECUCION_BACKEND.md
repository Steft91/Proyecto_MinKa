# Guion de ejecución y revisión del backend MinKa

Guion para demostrar el backend localmente desde la raíz del monorepo. El
archivo `.env` debe existir, estar ignorado por Git y tener valores locales;
nunca se muestran ni se copian sus tokens en comandos o capturas.

## 1. Revisar rama y configuración

```bash
git branch --show-current
git status --short --branch
git check-ignore -v .env
```

Durante la revisión de errores puedes ejecutar estos pasos desde la rama de
corrección en la que estás trabajando. Para las capturas finales de la versión
que presentarás, actualiza y valida `main`:

```bash
git fetch origin
git switch main
git pull --ff-only origin main
git describe --tags --exact-match
```

El último comando muestra el tag de la versión presentada. Si la rama de
corrección todavía no se ha promovido a `main`, sus resultados son provisionales
y no deben presentarse como evidencia de la versión etiquetada. El comando
`git check-ignore` debe confirmar que `.env` queda fuera de Git.

Las variables locales necesarias son `DATABASE_URL` y las cuatro URLs de base
de datos `IDENTITY_DATABASE_URL`, `REGISTRATION_DATABASE_URL`,
`REPUTATION_DATABASE_URL` y `NOTIFICATIONS_DATABASE_URL`. También se requieren
tokens internos compartidos entre la API y los servicios, y URLs locales para
Identidad, Inscripciones, Reputación y Notificaciones. Los valores ya están
preparados en el `.env` local.

Google/Gemini/Gmail no son necesarios para lint, cobertura ni para la suite de
integración aislada. Las claves de proveedores compartidas anteriormente se
dejaron vacías; se deben rotar antes de probar esos servicios externos.

## 2. Levantar PostgreSQL y preparar las bases

```bash
npm run docker:up
```

Esto levanta únicamente PostgreSQL del proyecto. Deben existir las bases
`minka`, `minka_identity`, `minka_registration`, `minka_reputation` y
`minka_notifications`. Si el volumen Docker es antiguo y faltan las cuatro
bases de servicios, créalas una sola vez antes de migrar.

Generar los clientes Prisma, aplicar migraciones y cargar las categorías/roles:

```bash
npm --workspace apps/api run db:generate
npm run db:identity:generate
npm run db:registration:generate
npm run db:reputation:generate
npm run db:notifications:generate

npm --workspace apps/api run db:migrate
npm run db:identity:migrate
npm run db:registration:migrate
npm run db:reputation:migrate
npm run db:notifications:migrate
npm --workspace apps/api run db:seed
```

En una base ya migrada Prisma dirá `No pending migrations to apply`. La semilla
es idempotente e inserta/actualiza los roles base y las cuatro categorías.

## 3. Compilar los cinco procesos backend

```bash
npm run build:api
npm run build:identity
npm run build:registration
npm run build:reputation
npm run build:notifications
```

Cada comando debe terminar sin errores de TypeScript o NestJS. Los servicios
son procesos separados y cada uno mantiene su propia base PostgreSQL.

## 4. Arrancar los procesos

Abre cinco terminales, todas en la raíz del repositorio. Ejecuta un comando por
terminal y déjalas abiertas:

```bash
npm run start:identity
```

```bash
npm run start:registration
```

```bash
npm run start:reputation
```

```bash
npm run start:notifications
```

```bash
npm run start:api
```

Puertos locales esperados:

| Proceso | Puerto |
|---|---:|
| API | 3000 |
| Identidad | 3010 |
| Inscripciones | 3011 |
| Reputación | 3012 |
| Notificaciones | 3013 |
| PostgreSQL | 5432 |

La salida de cada terminal debe indicar que Nest inició correctamente. Si un
proceso falla, revisa su error antes de continuar; no ocultes el fallo
arrancando solo Angular.

## 5. Comprobar salud y una respuesta funcional

En una sexta terminal, desde la raíz:

```bash
curl -i http://127.0.0.1:3000/api/v1/health
curl -i http://127.0.0.1:3010/api/v1/health
curl -i http://127.0.0.1:3011/api/v1/health
curl -i http://127.0.0.1:3012/api/v1/health
curl -i http://127.0.0.1:3013/api/v1/health
curl -i http://127.0.0.1:3000/api/v1/categories
```

Las cinco rutas `/health` deben responder HTTP 200 con `status: ok`. La última
ruta debe devolver las categorías autorizadas: limpieza, recuperación de
espacios, reciclaje y convivencia barrial. Esto comprueba que la API consulta
PostgreSQL y que las semillas están presentes.

## 6. Evidencia estática y cobertura

### Pruebas unitarias separadas por microservicio

Cada comando compila el microservicio y luego muestra los casos de prueba de su
archivo `*.test.mjs`. Las dependencias de PostgreSQL y de otros servicios se
simulan, por lo que estas pruebas no requieren levantar la base ni usar
credenciales reales. Los casos están organizados con `ARRANGE`, `ACT` y
`ASSERT` como en el ejemplo de Persona.

```bash
npm run test:unit:identity
npm run test:unit:registration
npm run test:unit:reputation
npm run test:unit:notifications
```

Para ejecutar todos los microservicios de una vez:

```bash
npm run test:unit:microservices
```

Pruebas incluidas inicialmente:

- Identidad: alta de sesión, asignación del rol ciudadano, creación de la
  proyección de elegibilidad, conversión de cuenta a sesión/perfil y bloqueo de
  cuentas suspendidas.
- Inscripciones: regla del corte de 24 horas, disponibilidad de cupos, bloqueo
  de cancelación después del inicio, creación de reserva y cancelación pendiente
  por suspensión sin penalización.
- Reputación: validación de la penalización tardía, idempotencia de la clave
  canónica y registro de participación con saldo y evento.
- Notificaciones: creación conjunta del aviso y correo, autorización para
  marcar leído y operación sin Gmail configurado.

En la primera ejecución local se verificaron **18 casos aprobados** en total:
3 de Identidad, 5 de Inscripciones, 4 de Reputación y 6 de Notificaciones
(incluye los dos casos existentes de codificación y renovación simulada de
Gmail).

### Análisis estático, cobertura e integración

```bash
npm run lint:backend
npm run lint:api:oxlint
npm run coverage:backend
npm run coverage:identity
npm run coverage:registration
npm run coverage:reputation
npm run coverage:notifications
npm run coverage:microservices
npm run test:s3:integration
npm run coverage:s3:integration
```

- `lint:backend`: ESLint sobre API, microservicios y contratos.
- `lint:api:oxlint`: análisis type-aware existente de la API.
- `coverage:backend`: pruebas unitarias de API con cobertura V8.
- `coverage:<microservicio>`: pruebas unitarias y cobertura del microservicio
  indicado sobre los módulos fuente que carga esa suite; se excluyen el cliente
  generado de Prisma y el acceso a base de datos. Cada porcentaje es
  independiente, inicial y no se debe confundir con la cobertura de integración
  ni con el porcentaje de funcionalidades terminadas.
- `coverage:microservices`: ejecuta las cuatro coberturas anteriores en orden.
- `test:s3:integration`: compila los cinco procesos, migra cinco bases aisladas
  en `127.0.0.1:55432`, ejecuta semillas y corre la suite de eventos S3 (11
  casos en esta rama).
- `coverage:s3:integration`: misma suite aislada, además genera cobertura de los
  módulos cargados por esos casos.

Resultados verificados el 16/12/2026 en esta rama:

- ESLint y Oxlint: sin errores.
- API: 49 pruebas unitarias aprobadas; 52.91% de sentencias, 40.93% de ramas,
  51.61% de funciones y 54.62% de líneas.
- En esa cobertura de API ya se incluyen pruebas de Propuestas y del flujo de
  publicación en Revisión administrativa. El porcentaje agregado bajó frente
  al reporte anterior porque ahora se cuenta más código de negocio y sus ramas
  pendientes; el anterior medía solo el código cargado por cuatro archivos de
  prueba. No compares porcentajes sin verificar qué archivos incluye cada reporte.
- Integración S3: 11/11 pruebas aprobadas.
- Cobertura S3: 67.83% de líneas, 55.36% de ramas y 65.05% de funciones para
  el conjunto de módulos cargados por esa suite.
- Cobertura unitaria por microservicio: Identidad 56.06% de líneas,
  Inscripciones 36.55%, Reputación 83.33% y Notificaciones 81.33%. Las cifras
  pueden cambiar al modificar las pruebas y el código.

Las métricas cambian al modificar código. La suite S3 usa bases aisladas,
tokens ficticios y proveedores externos desactivados; no demuestra un envío
real de Gmail ni una evaluación real de Gemini.

Los cuatro casos añadidos a Sprint 3 validan cupos duplicados/agotados, la
idempotencia del estado en Identidad, una corrección de Reputación con límites
de saldo y la entrega de un evento posterior al inicio sin penalización. El
total subió de 67.64% a 67.83% de líneas. Los módulos de Propuestas, Revisión
administrativa, Ciclo de vida y Evaluación siguen con cobertura baja en este
reporte porque la suite S3 no recorre sus flujos; deben medirse y cubrirse en
pruebas de API/Propuestas separadas, sin ampliar artificialmente la suite S3.

## 7. Cierre al terminar la demostración

Detén con `Ctrl+C` los cinco procesos Nest en sus terminales. PostgreSQL se
puede detener con:

```bash
npm run docker:down
```

Ese comando detiene el Compose local. No uses `docker compose down -v` para
conservar los datos de demostración.
