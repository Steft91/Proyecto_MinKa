# Pruebas manuales de aceptación desde Angular

Esta guía contrasta los recorridos visibles con los requisitos del documento
`Grupo1_Taller2_1 (1).pdf`. Se puede usar durante el desarrollo desde la rama
de corrección activa, con datos locales de prueba. Las capturas finales de la
versión presentada deben tomarse desde `main`, después de actualizarla y
confirmar su tag. No uses cuentas, información ni bases de producción.

## Qué significa el 80%

El encargo de clase pide **80% de avance de la propuesta del proyecto**. Eso no
significa que 80% de las funcionalidades ya estén aceptadas. La especificación
del proyecto fija un criterio más exigente: **100% de casos críticos, al menos
90% de los demás y cero fallos críticos abiertos**. Cuenta un requisito como
validado cuando se recorre desde el navegador, se observa el resultado esperado
y queda evidencia; una pantalla existente o una prueba de backend no bastan.

## Preparar la aplicación completa

1. Para pruebas provisionales, confirma que estás en la rama de corrección y
   que el árbol no contiene cambios de otra tarea. Antes de las capturas finales,
   actualiza `main` desde el remoto:

   ```bash
   git fetch origin
   git switch main
   git pull --ff-only origin main
   git describe --tags --exact-match
   ```

   Conserva tu `.env` local; no lo subas. Si el arreglo aún no se ha promovido
   hasta `main`, registra sus resultados como provisionales.
2. Revoca/rota las credenciales compartidas anteriormente. Usa valores nuevos
   solo en `.env`; las pruebas E2E automatizadas no necesitan proveedores reales.
3. Revisa en `.env` las cinco URLs de PostgreSQL, tokens internos compartidos
   entre API y servicios, y las URLs locales. Para desarrollo con procesos
   separados, los servicios deben escuchar en 3010–3013, la API en 3000 y
   Angular en 4200. La API debe apuntar a:

   ```text
   IDENTITY_SERVICE_URL=http://127.0.0.1:3010/api/v1
   REGISTRATION_SERVICE_URL=http://127.0.0.1:3011/api/v1
   REPUTATION_SERVICE_URL=http://127.0.0.1:3012/api/v1
   NOTIFICATIONS_SERVICE_URL=http://127.0.0.1:3013/api/v1
   REGISTRATION_EVENTS_API_URL=http://127.0.0.1:3000/api/v1
   IDENTITY_GATEWAY_ONLY=true
   ```

   Deja vacías las URLs/tokens de entrega externa `MINKA_EVALUATION_*` y
   `MINKA_NOTIFICATIONS_*` para que la API use los microservicios de evaluación
   y notificaciones incluidos en este repositorio.
   Para evaluar realmente con Gemini, `GEMINI_API_KEY` debe tener una clave
   vigente en `.env`; si está vacía, la API no despacha la solicitud a Gemini.
   Tras cambiarla, reinicia la API para que lea la configuración.
4. En una terminal, levanta PostgreSQL:

   ```bash
   npm run docker:up
   ```

   Si el volumen es anterior a los microservicios, verifica que existan las
   bases `minka_identity`, `minka_registration`, `minka_reputation` y
   `minka_notifications`; los scripts de inicialización de Docker solo corren
   al crear un volumen nuevo.
5. Desde la raíz, genera clientes, migra las cinco bases y carga roles y
   categorías:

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

6. Antes de arrancar procesos, comprueba cuáles ya están activos. Ejecuta los
   health checks del paso 7. **Inicia solo los servicios cuyo health check no
   responda HTTP 200.** Si aparece `EADDRINUSE`, el puerto ya lo está usando un
   proceso: detén con `Ctrl+C` el intento duplicado y vuelve a comprobar el
   health check. No mates el proceso que ya ocupa el puerto si su health check
   funciona.

   Para iniciar un servicio que falte, abre una terminal separada desde la raíz
   del repo, ejecuta su comando y déjala abierta. No vuelvas a ejecutar
   migraciones y semillas en cada arranque: eso se hace al preparar la base o
   cuando cambian los esquemas.

   Terminal 1, Identidad:

   ```bash
   npm run start:identity
   ```

   Terminal 2, Inscripciones:

   ```bash
   npm run start:registration
   ```

   Terminal 3, Reputación:

   ```bash
   npm run start:reputation
   ```

   Terminal 4, Notificaciones:

   ```bash
   npm run start:notifications
   ```

   Terminal 5, API:

   ```bash
   npm run start:api
   ```

   Terminal 6, Angular, solo si aún no está corriendo:

   ```bash
   npm run start:web
   ```

   Reputación y Notificaciones cargan `.env` al iniciar. Angular usa el proxy
   de desarrollo hacia `http://127.0.0.1:3000`.
7. Comprueba salud antes de probar la interfaz:

   ```bash
   curl -fsS http://127.0.0.1:3000/api/v1/health
   curl -fsS http://127.0.0.1:3010/api/v1/health
   curl -fsS http://127.0.0.1:3011/api/v1/health
   curl -fsS http://127.0.0.1:3012/api/v1/health
   curl -fsS http://127.0.0.1:3013/api/v1/health
   ```

   Si falla una, revisa esa terminal y el URL/token correspondiente antes de
   seguir. Una página Angular que responde en el puerto 4200 solo demuestra que
   cargó la interfaz; si el health de la API falla, las acciones que consultan
   datos no están listas para probar.

8. Cuando los cinco health checks respondan HTTP 200, abre
   `http://localhost:4200`. Si el navegador ya muestra la app, no reinicies
   Angular.

## Cómo reportar cada prueba mientras revisamos

Avanza un caso a la vez y dime:

1. RF o pantalla que probaste y con qué rol.
2. Qué hiciste, en orden.
3. Qué esperabas y qué ocurrió realmente.
4. Si falló, copia el mensaje visible y adjunta una captura sin datos privados.

Empezaremos por cargar el catálogo y revisar filtros/detalle. Después iremos a
Mi cuenta y Google. Si Google todavía no está configurado con credenciales
rotadas para `localhost`, podremos registrar ese bloqueo y continuar con las
pantallas públicas; no consideraremos OAuth probado hasta completar el ingreso
real.

## Recorrido de demostración con dos cuentas

Prepara una cuenta ciudadana y otra para revisión administrativa. El sistema no
tiene una pantalla para otorgar el rol de administrador: inicia sesión primero
con la segunda cuenta en la **base local** y asígnale `administrador` en la base
de la API de desarrollo. No lo hagas en una base compartida o productiva; cierra
sesión y vuelve a entrar para refrescar los permisos. Con los valores por
defecto del `.env.example` (`minka` como usuario y base), el alta local se puede
hacer así, sustituyendo el correo por el de la cuenta de prueba que ya inició
sesión:

```bash
docker compose exec postgres psql -U minka -d minka -c "
INSERT INTO usuario_rol (id_usuario_rol, id_usuario, id_rol)
SELECT gen_random_uuid(), u.id_usuario, r.id_rol
FROM usuario u CROSS JOIN rol r
WHERE lower(u.correo) = lower('admin-demo@example.invalid')
  AND r.nombre = 'administrador'
ON CONFLICT (id_usuario, id_rol) DO NOTHING;"
```

Si cambiaste `POSTGRES_USER` o `POSTGRES_DB`, reemplaza `minka` por esos
valores. Es solo bootstrap de demostración local, no es una función del
producto ni un procedimiento para producción.

Para retirar el permiso temporal después de la demostración, elimina solo la
asignación de administrador; conserva la cuenta y sus propuestas/auditoría de
prueba:

```sql
DELETE FROM usuario_rol ur
USING usuario u, rol r
WHERE ur.id_usuario = u.id_usuario
  AND ur.id_rol = r.id_rol
  AND lower(u.correo) = lower('admin-demo@example.invalid')
  AND r.nombre = 'administrador';
```

Ejecuta esta limpieza solo en la base local `minka`, nunca en una base
compartida o productiva. Cierra sesión y vuelve a entrar para actualizar los
permisos en la interfaz.

### Cuenta ciudadana

1. En “Mi cuenta”, inicia sesión con Google, completa el perfil y confirma que
   se muestra el estado del perfil y la reputación inicial.
2. En “Proponer actividad”, intenta guardar una propuesta incompleta y observa
   la validación. Después usa una categoría permitida, fecha futura, cupos
   válidos y ubicación de prueba dentro del polígono; guarda una propuesta
   ficticia y consulta su estado en “Mis propuestas”.
3. Regresa a “Mis propuestas” y abre el detalle. Comprueba el resultado de
   evaluación, la decisión o derivación y el historial. Para verificar Gemini
   real, observa el resultado y el modelo registrados; un error de proveedor o
   resultado ambiguo debe terminar en revisión, no en publicación automática.
4. En “Catálogo de actividades”, filtra por categoría/fecha/lugar, abre el
   detalle y comprueba disponibilidad. Reserva con la primera cuenta; intenta
   reservar con otra cuando quede un solo cupo y confirma que no se excede.
5. En “Mis inscripciones”, cancela antes de 24 horas y luego prueba dentro de
   las 24 horas con actividades de prueba. Comprueba el estado, el cupo y el
   saldo. Una cancelación iniciada o posterior al inicio debe rechazarse.
6. Abre “Notificaciones” y comprueba que aparecen avisos de propuesta e
   inscripción. Con un remitente de prueba autorizado, confirma el correo;
   provoca una indisponibilidad temporal de Gmail solo en ambiente de prueba y
   comprueba que el aviso interno permanece y el correo se reintenta sin
   duplicarse.

### Cuenta administradora

1. En “Administración”, abre la propuesta derivada, escribe el motivo y aprueba
   o rechaza. Regresa como ciudadano y confirma el estado, motivo e historial.
2. Si tienes una actividad propia de prueba, abre su gestión y recorre la
   cancelación, solicitud de reprogramación y reasignación que aparezcan en la
   interfaz. Verifica el motivo y que no se transfieran inscripciones a una
   actividad nueva sin reinscripción.
3. Confirma en la interfaz las notificaciones de la decisión. Contrasta los
   eventos de auditoría disponibles en la vista/historial y conserva evidencia
   del actor, momento, motivo y resultado. La base puede ayudar a depurar, pero
   una consulta SQL por sí sola no prueba que el usuario pueda operar el flujo
   desde Angular.

### Asistencia QR/GPS y registro excepcional de respaldo (HU10)

La ruta principal genera QR temporales de entrada y salida, y valida la
inscripción y ubicación desde la cuenta participante. Cada QR dura hasta cinco
minutos; al emitir otro del mismo hito, el anterior se revoca. Cada participante
puede registrar cada hito una vez. El API guarda el hash del token, la distancia
calculada y la precisión, no las coordenadas exactas. El registro excepcional
permanece como respaldo, requiere testigo/evidencia escrita y revisión admin.
El flujo real con cámara/GPS queda **pendiente de aceptación en dispositivo**
hasta hacer el recorrido indicado abajo.

1. Asegura que API, Inscripciones y Reputación estén activos. Migra los esquemas
   locales de API y Reputación antes de arrancar:

   ```bash
   npm --workspace apps/api run db:migrate
   npm run db:reputation:migrate
   npm run start:registration
   npm run start:reputation
   npm run start:api
   ```

   Si alguno ya está ejecutándose, reinícialo para cargar el código actualizado.
   Conserva las terminales abiertas. No necesitas migrar Inscripciones para este
   cambio. Si algún proceso ya está activo, reinícialo para cargar el código y
   el esquema actualizados.
2. Con la cuenta organizadora, crea y espera a que se publique una propuesta con
   cupo `1`, usando una fecha futura y punto de ubicación válido. Para una prueba
   el mismo día, deja suficiente margen para aprobación e inscripción; por
   ejemplo, inicio 30 minutos después de publicarse y fin 10 minutos después del
   inicio. La API rechaza inicios pasados.
3. Con una segunda cuenta ciudadana, inscríbete antes de la hora de inicio. La
   lista de asistencia solo incluye inscripciones activas.
4. En el dispositivo que se usará para mostrar el QR, inicia sesión como
   organizador y abre la actividad → **Gestionar actividad** → **Asistencia**.
   Al llegar la hora prevista, inicia el registro de asistencia y genera el QR
   de entrada. Mantén la pantalla visible para que la persona lo escanee.
5. En el teléfono de la persona inscrita, abre **Mis inscripciones** →
   **Registrar asistencia con QR y GPS**. Concede permisos de cámara y ubicación,
   escanea el QR y confirma que muestra entrada registrada, distancia ≤100 m y
   precisión ≤50 m. Si el navegador no soporta lectura QR, permite pegar el
   token visible del QR y continuar con GPS.
   En un teléfono real, Angular debe abrirse en un contexto seguro HTTPS para
   autorizar cámara y geolocalización (localhost es excepción solo en el propio
   equipo). Si se abre la IP local del computador por HTTP y el navegador bloquea
   esos permisos, registra esa limitación y usa el respaldo excepcional; no lo
   cuentes como una prueba fallida de las validaciones del servidor.
6. Repite en el horario de actividad con un QR de salida. La salida requiere una
   entrada previa de esa misma cuenta. Comprueba que cada hito queda reflejado
   en el panel del organizador como validado por QR y GPS.
7. Si cámara, GPS o calidad de señal bloquean el registro, usa el formulario
   **Registrar un hito con evidencia**: el organizador selecciona a la persona,
   explica el motivo, registra testigo y evidencia verificable. El administrador
   revisa **Administración** → **Revisar excepciones de asistencia** y aprueba o
   rechaza con un motivo. Esto valida el respaldo excepcional, no el QR/GPS.
8. Cuando la actividad termine, aunque sea antes de la hora prevista, vuelve al
   panel organizador y completa **Reporte de finalización**. Aplica un resultado
   al grupo o asigna resultados distintos por participante. Escribe el testigo y
   una evidencia concreta del trabajo y de los casos individuales. La participación
   completa requiere entrada y salida confirmadas; “asistió sin realizar la
   actividad” requiere entrada confirmada; la inasistencia no debe tener marcas
   de presencia. Al enviar el reporte se cierra la actividad y revoca los QR.
9. Con la cuenta administradora, abre **Administración → Revisión de asistencia
   y finalización** y resuelve los resultados. Hasta la aprobación no se mueve
   la reputación; si se rechaza un resultado, ese caso queda sin movimiento.
   Reglas: participación completa +10 puntos/+0,5 estrellas; asistió sin realizar
   la actividad −2 puntos/sin cambio de estrellas; inasistencia confirmada −5
   puntos/−1 estrella. La actividad puede cerrarse antes de la hora programada.
10. Confirma el saldo actualizado en **Mi cuenta**. Si falla Reputación, el cierre
   puede reintentarse; las claves de evento evitan duplicar movimientos.

La evidencia excepcional es una descripción escrita y un testigo; este MVP no
sube archivos o fotografías. Para declarar RF10 aceptado todavía hay que hacer
el recorrido QR de entrada y salida con un dispositivo real, comprobar el
bloqueo fuera de radio y con mala precisión, y conservar evidencia sin
coordenadas personales. Si solo se demuestra el respaldo, reporta RF10 como
implementado parcialmente y validado por excepción.

## Matriz honesta contra los RF del documento

Estado observado en el código revisado; no sustituye la ejecución con usuarios
ni la aceptación de interesados. Al guardar capturas, indica la rama y el tag
que validaste.

| RF | Prueba visible o evidencia | Estado para aceptación manual |
|---|---|---|
| RF01 Google, perfil y edad | Mi cuenta → Google → completar perfil | Google real pendiente; E2E solo simula Google. |
| RF02 permisos, reputación, suspensión/reactivación | Probar roles, proponer con distintos saldos y volver a entrar tras cambiar estado | Parcial: controles/backend existen; no hay gestión completa de suspensión/reanimación desde UI. |
| RF03 catálogo y filtros | Catálogo → categoría, fecha, lugar, detalle y cupos | E2E de navegador aprobado; repetir con datos locales propios. |
| RF04 propuesta y validación | Formulario → validaciones → guardar y consultar estado | Recorrido E2E aprobado; falta aceptación con interesados. |
| RF05 evaluación IA | Propuesta → resultado/derivación e historial | Adaptador real existe; Gemini real no se usó en E2E. |
| RF06 revisión administrativa | Administración → motivo → decisión | E2E aprobado con datos/provider simulados; revisión real pendiente. |
| RF07 historial y cambios | Detalle de propuesta → historial; editar si está permitido | Parcial; verificar cada restricción con usuario. |
| RF08 cancelar/reprogramar/reasignar | Gestionar actividad y revisar solicitudes | Algunas vistas y flujos E2E existen; aceptación de todos los escenarios pendiente. |
| RF09 inscripciones y cupos | Catálogo → reservar → Mis inscripciones → cancelar | E2E e integración de Sprint 3 aprobados; repetir con dos cuentas. |
| RF10 QR y GPS de entrada/salida | Organizador emite QR → participante escanea desde Mis inscripciones → valida ubicación; respaldo por excepción y revisión admin | QR temporal, geocerca de 100 m, umbral GPS de 50 m y fallback excepcional implementados; aceptación con dispositivo real pendiente. |
| RF11 cierre, premios, inasistencia y correcciones | Enviar reporte de finalización temprano o a la hora prevista; revisar resultados; consultar saldo en Mi cuenta | Reporte grupal/individual y revisión admin implementados; completa +10/+0,5, solo asistencia −2/0 y ausencia −5/−1 con idempotencia. Falta aceptación manual integrada. |
| RF12 observaciones del organizador | No se encontró una pantalla/flujo Angular de observaciones | Pendiente de implementación. |
| RF13 reportes administrativos | No se encontró una pantalla/flujo de reportes | Pendiente de implementación. |
| RF14 aviso interno y Gmail | Notificaciones y correo de prueba | Interno integrado; envío/reintentos reales de Gmail pendientes de validar con cuenta nueva. |
| RF15 auditoría | Historial visible de propuesta; operaciones sensibles | Parte de la auditoría existe; validar cobertura visible de actor, fecha, motivo y valores anterior/nuevo. |

No declares “más del 80% de cumplimiento” sumando pruebas aprobadas. Los E2E
aprobados prueban los escenarios escritos, no todos los criterios de los 15 RF.
RF10 ya tiene la ruta principal QR/GPS y el plan B; falta completar su aceptación
manual con dispositivo real. RF12 y RF13 no
están implementados en el front y RF11 requiere validar manualmente el cierre;
por eso el alcance actual todavía no respalda una aceptación global superior al
80%. El documento de requisitos exige además 100% de los casos críticos y ≥90%
de los restantes. Registra cada criterio como **aprobado**, **fallido** o
**pendiente**, con captura y paso reproducible.

## Evidencia para revisión de interfaz

Para cada problema visual o de flujo registra: RF, cuenta/rol, ruta, tamaño de
pantalla, pasos, resultado esperado, resultado real, captura y severidad. Prueba
al menos escritorio y ancho móvil de 360 px, teclado, mensajes de error,
cargando, estado vacío y reintento. No pongas correos, tokens, coordenadas
personales ni datos reales en capturas del repositorio.
