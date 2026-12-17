# Decisiones de integración del Sprint 3

**Base:** `integration-s3`, basada en `b/s3-ajustes-angular` e incorporando
`s2/candidato-cross-spawn`.

## Política de cancelación de inscripciones

- No se permite la cancelación voluntaria cuando la actividad ya inició. La API
  responde con conflicto y conserva la inscripción, el cupo y la reputación.
- Una inscripción `pendiente_suspension` puede cancelarse voluntariamente antes
  del inicio. Cambia a `cancelada_ciudadano`, libera el cupo y no genera una
  penalización adicional. No requiere que la cuenta suspendida vuelva a ser
  elegible para ejecutar esta liberación.
- Para una inscripción activa se conserva la regla vigente: dentro de las 24
  horas previas se registra la penalización de cancelación tardía; antes de ese
  plazo no se descuenta reputación.
- Estas reglas aplican a las cancelaciones iniciadas por el ciudadano. La
  cancelación de una actividad y la liberación automática por suspensión siguen
  sus propios flujos.

## Asistencia, reporte de finalización y reputación

- El organizador puede finalizar la actividad antes del fin previsto cuando el
  trabajo efectivamente termine. El cierre captura la hora real, revoca los QR
  vigentes y requiere un resultado para cada inscripción activa.
- Puede aplicar el mismo resultado a todo el grupo y corregir casos individuales.
  El reporte incluye testigo y evidencia escrita; cada resultado queda pendiente
  de revisión administrativa. No se asigna ni se penaliza reputación mientras
  la revisión siga pendiente. Rechazar un resultado deja ese caso sin movimiento.
- Participación completa: requiere entrada y salida confirmadas y, con aprobación
  administrativa, suma **+10 puntos/+0,5 estrellas**.
- Asistencia confirmada sin realizar la actividad: requiere entrada confirmada;
  con aprobación administrativa, resta **2 puntos y no modifica estrellas**.
- Inasistencia confirmada: no debe tener marcas de presencia; con aprobación
  administrativa, resta **5 puntos y 1 estrella**.
- El sistema conserva el límite de cero puntos y aplica cada movimiento una sola
  vez por actividad y participante. El registro excepcional de entrada/salida
  sigue siendo el respaldo cuando falla QR/GPS y no sustituye la evidencia de
  finalización de la actividad.

## Evidencia automatizada prevista

- Integración de backend: `npm run test:s3:integration`.
- Cobertura del recorrido integrado: `npm run coverage:s3:integration`.
- Interfaz Angular: Playwright cubre reserva/cancelación, cancelación pendiente
  por suspensión y bloqueo de cancelación tras el inicio.
- Análisis estático y cobertura unitaria del backend: consultar
  [`GUIA_VALIDACION_S3.md`](GUIA_VALIDACION_S3.md).

La política queda implementada en el servicio de inscripciones y expresada en
la interfaz. La evidencia se considera aprobada únicamente después de ejecutar
los comandos y guardar sus resultados; agregar una prueba no equivale a que ya
haya pasado.
