import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AttendanceService } from './attendance.service.js';

const owner = 'e4833191-b26a-41d2-8253-f58f63935170';
const attendee = 'b24aa50e-324a-4a58-b2a5-8a6ca6d91ae2';
const activityId = '20fa05d3-96dd-4479-9209-9d3e0ee120fd';
const session: SesionActual = {
  id_usuario: owner,
  correo: 'organizer@example.invalid',
  correo_verificado: true,
  perfil_completo: true,
  mayor_edad: true,
  estado: 'activo',
  roles: ['ciudadano'],
  puntos: 0,
  estrellas: 5,
};

function setup(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  const activity = {
    id_actividad: activityId,
    id_organizador_actual: owner,
    estado: 'publicada',
    contenido_aprobado_json: {
      inicio_previsto: new Date(now - 60_000).toISOString(),
      fin_previsto: new Date(now + 60_000).toISOString(),
      titulo: 'Actividad de prueba',
    },
    propuesta: {
      titulo: 'Actividad de prueba',
      inicio_previsto: new Date(now - 60_000),
      fin_previsto: new Date(now + 60_000),
      latitud_lugar: 0,
      longitud_lugar: 0,
    },
  };
  const mocks = {
    findActivity: vi.fn().mockResolvedValue(activity),
    findAttendanceSession: vi.fn().mockResolvedValue(null),
    createAttendanceSession: vi.fn().mockResolvedValue({ id_sesion: 'session-1', id_actividad: activityId, abierta_en: new Date(), cerrada_en: null }),
    registrationsRoster: vi.fn().mockResolvedValue([{ id_inscripcion: 'entry-1', id_usuario: attendee, estado: 'activa' }]),
    findPerson: vi.fn().mockResolvedValue({ persona: { nombres: 'Ana', apellidos: 'Prueba' } }),
    findExistingException: vi.fn().mockResolvedValue(null),
    findSavedException: vi.fn().mockResolvedValue({
      id_excepcion: 'exception-1', id_actividad: activityId, id_usuario: attendee, hito: 'entrada',
      estado: 'aprobada', motivo: 'Falla de cámara', testigo: 'Testigo', evidencia: 'Evidencia',
      reportada_en: new Date(), decision_motivo: 'Verificado', resuelta_en: new Date(),
    }),
    updateExceptionMany: vi.fn().mockResolvedValue({ count: 1 }),
    findAllExceptions: vi.fn().mockResolvedValue([]),
    findAllActivities: vi.fn().mockResolvedValue([]),
    createException: vi.fn().mockResolvedValue({
      id_excepcion: 'exception-1', id_actividad: activityId, id_usuario: attendee,
      hito: 'entrada', estado: 'pendiente', motivo: 'Falla de cámara', testigo: 'Testigo',
      evidencia: 'Confirmó su llegada', reportada_en: new Date(), decision_motivo: null,
    }),
    createQr: vi.fn().mockResolvedValue({}),
    createQrMark: vi.fn().mockImplementation(({ data }) => Promise.resolve({
      id_registro: 'qr-mark-1', ...data, registrado_en: new Date(),
    })),
    audit: vi.fn().mockResolvedValue(undefined),
    reputation: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    codigoQrAsistencia: {
      findFirst: vi.fn().mockResolvedValue({ hito: 'entrada' }),
      create: mocks.createQr,
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    registroQrAsistencia: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: mocks.createQrMark,
    },
    excepcionAsistencia: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: mocks.createException,
    },
    sesionAsistencia: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    },
    actividad: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    client: {
      actividad: { findUnique: mocks.findActivity, findMany: mocks.findAllActivities, updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      sesionAsistencia: {
        findUnique: mocks.findAttendanceSession,
        create: mocks.createAttendanceSession,
        update: vi.fn().mockResolvedValue({}),
      },
      excepcionAsistencia: {
        findMany: mocks.findAllExceptions,
        findUnique: mocks.findSavedException,
        updateMany: mocks.updateExceptionMany,
        findFirst: mocks.findExistingException,
        create: mocks.createException,
      },
      codigoQrAsistencia: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: mocks.createQr,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      registroQrAsistencia: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
        create: mocks.createQrMark,
      },
      usuario: { findUnique: mocks.findPerson, findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((work: (transaction: typeof tx) => unknown) => work(tx)),
    },
  };
  const service = new AttendanceService(
    prisma as never,
    { assertActive: vi.fn(), assertAdmin: vi.fn() } as never,
    { record: mocks.audit } as never,
    { attendanceRoster: mocks.registrationsRoster } as never,
    { apply: mocks.reputation } as never,
  );
  return { service, prisma, mocks, activity, tx };
}

describe('AttendanceService: plan B con testigo y evidencia', () => {
  it('lista evidencias pendientes con nombre y título de actividad', async () => {
    // ARRANGE
    const { service, mocks } = setup();
    mocks.findAllExceptions.mockResolvedValue([{
      id_excepcion: 'exception-1', id_actividad: activityId, id_usuario: attendee, hito: 'entrada', estado: 'pendiente',
      motivo: 'GPS sin señal', testigo: 'María', evidencia: 'Verificación directa', reportada_en: new Date('2026-12-17T12:00:00Z'), decision_motivo: null,
      participante: { persona: { nombres: 'Ana', apellidos: 'Prueba' } },
    }]);
    mocks.findAllActivities.mockResolvedValue([{ id_actividad: activityId, propuesta: { titulo: 'Jornada comunitaria' } }]);
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };

    // ACT
    const result = await service.pendingExceptions(admin);

    // ASSERT
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ nombre_participante: 'Ana Prueba', titulo_actividad: 'Jornada comunitaria', estado: 'pendiente' });
  });

  it('lista historial resuelto con revisor opcional y limita la consulta a cien registros', async () => {
    // ARRANGE
    const { service, mocks } = setup();
    mocks.findAllExceptions.mockResolvedValue([{
      id_excepcion: 'exception-2', id_actividad: activityId, id_usuario: attendee, hito: 'finalizacion', estado: 'aprobada',
      resultado_finalizacion: 'participacion_completa', motivo: 'Actividad completada', testigo: 'Ana', evidencia: 'Limpieza realizada',
      reportada_en: new Date('2026-12-17T12:00:00Z'), resuelta_en: new Date('2026-12-17T13:00:00Z'), decision_motivo: 'Confirmado',
      participante: { persona: { nombres: 'Ana', apellidos: 'Prueba' } },
      revisor: { persona: { nombres: 'Admin', apellidos: 'MinKa' } },
    }]);
    mocks.findAllActivities.mockResolvedValue([{ id_actividad: activityId, propuesta: { titulo: 'Jornada comunitaria' } }]);
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };

    // ACT
    const result = await service.exceptionHistory(admin);

    // ASSERT
    expect(result[0]).toMatchObject({
      nombre_participante: 'Ana Prueba', nombre_revisor: 'Admin MinKa', titulo_actividad: 'Jornada comunitaria',
      resultado_finalizacion: 'participacion_completa',
    });
    expect(mocks.findAllExceptions).toHaveBeenCalledWith(expect.objectContaining({ take: 100, where: { estado: { in: ['aprobada', 'rechazada'] } } }));
  });

  it('reintenta la liquidación de una finalización aprobada tras el cierre', async () => {
    // ARRANGE
    const { service, mocks } = setup({
      findSavedException: vi.fn().mockResolvedValue({ id_excepcion: 'exception-3', id_actividad: activityId, id_usuario: attendee, hito: 'finalizacion', estado: 'aprobada', resultado_finalizacion: 'participacion_completa' }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: new Date() }),
      registrationsRoster: vi.fn().mockResolvedValue([{ id_usuario: attendee, estado: 'activa' }]),
    });
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    mocks.findAllExceptions.mockResolvedValue([{
      id_usuario: attendee, hito: 'finalizacion', estado: 'aprobada', resultado_finalizacion: 'participacion_completa',
    }]);

    // ACT
    const result = await service.retryFinalizationSettlement(admin, 'exception-3');

    // ASSERT
    expect(result).toEqual({ participaciones_completas: 1, inasistencias: 0, incidencias_pendientes: 0 });
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({ id_usuario: attendee, tipo: 'participacion', puntos_delta: 10 }));
  });

  it('rechaza reintentar una excepción inexistente, que no sea finalización o sin cierre', async () => {
    // ARRANGE
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    const missing = setup({ findSavedException: vi.fn().mockResolvedValue(null) });
    const wrongMilestone = setup({ findSavedException: vi.fn().mockResolvedValue({ hito: 'entrada', estado: 'aprobada' }) });
    const notClosed = setup({
      findSavedException: vi.fn().mockResolvedValue({ id_excepcion: 'exception-3', id_actividad: activityId, hito: 'finalizacion', estado: 'aprobada' }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });

    // ACT + ASSERT
    await expect(missing.service.retryFinalizationSettlement(admin, 'missing')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'EXCEPCION_NO_ENCONTRADA' }),
    });
    await expect(wrongMilestone.service.retryFinalizationSettlement(admin, 'exception-3')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'FINALIZACION_NO_APROBADA' }),
    });
    await expect(notClosed.service.retryFinalizationSettlement(admin, 'exception-3')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ACTIVIDAD_NO_FINALIZADA' }),
    });
  });

  it('aprueba una evidencia excepcional y registra decisión administrativa', async () => {
    // ARRANGE
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    const { service, mocks } = setup();

    // ACT
    const result = await service.resolveException(admin, 'exception-1', { decision: 'aprobada', motivo: ' Verificado presencialmente ' });

    // ASSERT
    expect(result.estado).toBe('aprobada');
    expect(mocks.updateExceptionMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_excepcion: 'exception-1', estado: 'pendiente' },
      data: expect.objectContaining({ estado: 'aprobada', resuelta_por: 'admin-1', decision_motivo: 'Verificado presencialmente' }),
    }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ accion: 'asistencia_excepcional_resuelta', estado_nuevo: 'aprobada' }));
  });

  it('rechaza resolución sin motivo y detecta evidencia ya resuelta por otra decisión', async () => {
    // ARRANGE
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    const { service, mocks } = setup();
    await expect(service.resolveException(admin, 'exception-1', { decision: 'aprobada', motivo: '  ' }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'MOTIVO_REQUERIDO' }) });
    mocks.updateExceptionMany.mockResolvedValue({ count: 0 });
    mocks.findSavedException.mockResolvedValue({ ...mocks.findSavedException(), estado: 'rechazada', decision_motivo: 'Otra decisión' });

    // ACT + ASSERT
    await expect(service.resolveException(admin, 'exception-1', { decision: 'aprobada', motivo: 'Confirmado' }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'EXCEPCION_RESUELTA' }) });
  });

  it('permite reintentar la misma decisión y rechaza una excepción que desapareció', async () => {
    // ARRANGE
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    const sameDecision = setup({
      updateExceptionMany: vi.fn().mockResolvedValue({ count: 0 }),
      findSavedException: vi.fn().mockResolvedValue({
        id_excepcion: 'exception-1', id_actividad: activityId, id_usuario: attendee, hito: 'entrada', estado: 'aprobada',
        motivo: 'Falla', testigo: 'Testigo', evidencia: 'Evidencia', reportada_en: new Date(), decision_motivo: 'Confirmado',
      }),
    });
    const missing = setup({ findSavedException: vi.fn().mockResolvedValue(null) });

    // ACT + ASSERT
    await expect(sameDecision.service.resolveException(admin, 'exception-1', { decision: 'aprobada', motivo: 'Confirmado' }))
      .resolves.toMatchObject({ estado: 'aprobada' });
    await expect(missing.service.resolveException(admin, 'missing', { decision: 'aprobada', motivo: 'Confirmado' }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'EXCEPCION_NO_ENCONTRADA' }) });
  });

  it('construye el panel con estados de QR y excepciones y habilita iniciar al organizador dentro del horario', async () => {
    // ARRANGE
    const { service, prisma } = setup();
    vi.mocked(prisma.client.registroQrAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada' },
    ] as never);
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'salida', estado: 'pendiente', resultado_finalizacion: null },
      { id_usuario: attendee, hito: 'finalizacion', estado: 'pendiente', resultado_finalizacion: 'participacion_completa' },
    ] as never);
    vi.mocked(prisma.client.usuario.findMany).mockResolvedValue([
      { id_usuario: attendee, persona: { nombres: 'Ana', apellidos: 'Prueba' } },
    ] as never);

    // ACT
    const result = await service.panel(session, activityId);

    // ASSERT
    expect(result).toMatchObject({ titulo: 'Actividad de prueba', puede_iniciar: true, puede_cerrar: false, puede_finalizar: false });
    expect(result.participantes[0]).toMatchObject({
      id_usuario: attendee, nombre: 'Ana Prueba', entrada: 'confirmada_qr', salida: 'pendiente',
      resultado_finalizacion: 'participacion_completa', estado_finalizacion: 'pendiente',
    });
  });

  it('permite a administración consultar el panel, pero reserva iniciar y finalizar al organizador', async () => {
    // ARRANGE
    const { service, prisma } = setup();
    const admin: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    vi.mocked(prisma.client.sesionAsistencia.findUnique).mockResolvedValue({
      id_actividad: activityId, abierta_en: new Date(), cerrada_en: null,
    } as never);

    // ACT
    const result = await service.panel(admin, activityId);

    // ASSERT
    expect(result).toMatchObject({ puede_iniciar: false, puede_cerrar: false, puede_finalizar: false });
    expect(result.participantes[0]).toMatchObject({ estado_inscripcion: 'activa', entrada: 'sin_registro', salida: 'sin_registro' });
  });

  it('emite un QR temporal y persiste solo el hash del token', async () => {
    // ARRANGE
    const { service, mocks } = setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });

    // ACT
    const result = await service.issueQr(session, activityId, { hito: 'entrada' });

    // ASSERT
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.hito).toBe('entrada');
    expect(mocks.createQr).toHaveBeenCalledWith({ data: expect.objectContaining({
      token_hash: createHash('sha256').update(result.token).digest('hex'),
    }) });
    expect(JSON.stringify(mocks.createQr.mock.calls)).not.toContain(result.token);
  });

  it('no emite el QR de salida sin entrada y lo permite con evidencia de entrada pendiente', async () => {
    // ARRANGE
    const noEntry = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    const exceptionalEntry = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    vi.mocked(exceptionalEntry.prisma.client.excepcionAsistencia.findFirst).mockResolvedValue({ id_excepcion: 'exception-1' } as never);

    // ACT + ASSERT
    await expect(noEntry.service.issueQr(session, activityId, { hito: 'salida' })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ENTRADA_REQUERIDA' }),
    });
    await expect(exceptionalEntry.service.issueQr(session, activityId, { hito: 'salida' })).resolves.toMatchObject({ hito: 'salida' });
    expect(noEntry.mocks.createQr).not.toHaveBeenCalled();
    expect(exceptionalEntry.mocks.createQr).toHaveBeenCalledOnce();
  });

  it('rechaza una lectura GPS con precisión peor de 50 metros antes de guardar', async () => {
    // ARRANGE
    const { service, prisma } = setup();

    // ACT + ASSERT
    await expect(service.scanQr({ ...session, id_usuario: attendee }, activityId, {
      token: 'A'.repeat(43), latitud: 0, longitud: 0, precision_m: 51,
    })).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'GPS_PRECISION_INSUFICIENTE' }) });
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza una lectura situada fuera del radio de 100 metros', async () => {
    // ARRANGE
    const { service, prisma } = setup();

    // ACT + ASSERT
    await expect(service.scanQr({ ...session, id_usuario: attendee }, activityId, {
      token: 'A'.repeat(43), latitud: 1, longitud: 1, precision_m: 5,
    })).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'FUERA_DEL_RADIO' }) });
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });

  it('registra el hito QR dentro del radio sin persistir las coordenadas exactas', async () => {
    // ARRANGE
    const { service, mocks } = setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });

    // ACT
    const result = await service.scanQr({ ...session, id_usuario: attendee }, activityId, {
      token: 'A'.repeat(43), latitud: 0, longitud: 0, precision_m: 8,
    });

    // ASSERT
    expect(result).toMatchObject({ hito: 'entrada', distancia_m: 0, precision_m: 8 });
    const persisted = mocks.createQrMark.mock.calls[0]?.[0]?.data;
    expect(persisted).toMatchObject({ id_actividad: activityId, id_usuario: attendee, hito: 'entrada' });
    expect(persisted).not.toHaveProperty('latitud');
    expect(persisted).not.toHaveProperty('longitud');
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ accion: 'asistencia_qr_registrada' }), expect.any(Object));
  });

  it('rechaza QR vencido, un hito duplicado y salida sin entrada', async () => {
    // ARRANGE
    const invalidQr = setup();
    invalidQr.tx.codigoQrAsistencia.findFirst.mockResolvedValue(null);
    const duplicate = setup();
    duplicate.tx.registroQrAsistencia.findUnique.mockResolvedValue({ id_registro: 'already-marked' } as never);
    const exitWithoutEntry = setup();
    exitWithoutEntry.tx.codigoQrAsistencia.findFirst.mockResolvedValue({ hito: 'salida' } as never);
    const input = { token: 'A'.repeat(43), latitud: 0, longitud: 0, precision_m: 5 };
    const participant = { ...session, id_usuario: attendee };

    // ACT + ASSERT
    await expect(invalidQr.service.scanQr(participant, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'QR_INVALIDO_O_VENCIDO' }),
    });
    await expect(duplicate.service.scanQr(participant, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'HITO_YA_REGISTRADO' }),
    });
    await expect(exitWithoutEntry.service.scanQr(participant, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ENTRADA_REQUERIDA' }),
    });
  });

  it('reutiliza una sesión abierta y no puede volver a abrir una sesión cerrada', async () => {
    // ARRANGE
    const openSession = { id_actividad: activityId, abierta_en: new Date(), cerrada_en: null };
    const alreadyOpen = setup({ findAttendanceSession: vi.fn().mockResolvedValue(openSession) });
    const alreadyClosed = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ ...openSession, cerrada_en: new Date() }) });

    // ACT + ASSERT
    await expect(alreadyOpen.service.open(session, activityId)).resolves.toBe(openSession);
    await expect(alreadyClosed.service.open(session, activityId)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ASISTENCIA_CERRADA' }),
    });
    expect(alreadyOpen.mocks.createAttendanceSession).not.toHaveBeenCalled();
    expect(alreadyClosed.mocks.createAttendanceSession).not.toHaveBeenCalled();
  });

  it('rechaza escaneo sin inscripción activa y QR que representa finalización', async () => {
    // ARRANGE
    const notRegistered = setup({ registrationsRoster: vi.fn().mockResolvedValue([]) });
    const finalizationQr = setup();
    finalizationQr.tx.codigoQrAsistencia.findFirst.mockResolvedValue({ hito: 'finalizacion' } as never);
    const input = { token: 'A'.repeat(43), latitud: 0, longitud: 0, precision_m: 5 };
    const participant = { ...session, id_usuario: attendee };

    // ACT + ASSERT
    await expect(notRegistered.service.scanQr(participant, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'INSCRIPCION_NO_ACTIVA' }),
    });
    await expect(finalizationQr.service.scanQr(participant, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'QR_HITO_INVALIDO' }),
    });
  });

  it('abre el registro durante el horario y audita el inicio', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    const result = await service.open(session, activityId);

    // ASSERT
    expect(result).toMatchObject({ id_sesion: 'session-1' });
    expect(mocks.createAttendanceSession).toHaveBeenCalledWith({ data: { id_actividad: activityId, abierta_por: owner } });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ accion: 'asistencia_abierta' }));
  });

  it('no permite abrir asistencia antes de la hora programada', async () => {
    // ARRANGE
    const { service, mocks } = setup();
    const now = Date.now();
    const startsAt = new Date(now + 60_000).toISOString();
    mocks.findActivity.mockResolvedValue({
      id_actividad: activityId,
      id_organizador_actual: owner,
      estado: 'publicada',
      contenido_aprobado_json: { inicio_previsto: startsAt, fin_previsto: new Date(now + 120_000).toISOString() },
      propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now + 60_000), fin_previsto: new Date(now + 120_000) },
    });

    // ACT + ASSERT
    await expect(service.open(session, activityId)).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.createAttendanceSession).not.toHaveBeenCalled();
  });

  it('rechaza que una cuenta ajena abra asistencia', async () => {
    // ARRANGE
    const { service, mocks } = setup();
    const other = { ...session, id_usuario: attendee };

    // ACT + ASSERT
    await expect(service.open(other, activityId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.createAttendanceSession).not.toHaveBeenCalled();
  });

  it('registra entrada excepcional solo para una inscripción activa y deja evidencia pendiente para administración', async () => {
    // ARRANGE
    const { service, mocks } = setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });

    // ACT
    const result = await service.reportException(session, activityId, {
      id_usuario: attendee,
      hito: 'entrada',
      motivo: 'Falla de cámara en el computador de prueba',
      testigo: 'Testigo de demostración',
      evidencia: 'Se verificó presencialmente la llegada de la persona inscrita.',
    });

    // ASSERT
    expect(result).toMatchObject({ estado: 'pendiente', hito: 'entrada', nombre_participante: 'Ana Prueba' });
    expect(mocks.createException).toHaveBeenCalledWith({ data: expect.objectContaining({
      id_usuario: attendee, hito: 'entrada', reportada_por: owner,
    }) });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ accion: 'asistencia_excepcional_reportada' }), expect.any(Object));
  });

  it('no permite reportar asistencia de una persona sin inscripción activa', async () => {
    // ARRANGE
    const { service, mocks } = setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
      registrationsRoster: vi.fn().mockResolvedValue([]),
    });

    // ACT + ASSERT
    await expect(service.reportException(session, activityId, {
      id_usuario: attendee, hito: 'entrada', motivo: 'Prueba', testigo: 'Testigo', evidencia: 'Evidencia',
    })).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'INSCRIPCION_NO_ACTIVA' }) });
    expect(mocks.createException).not.toHaveBeenCalled();
  });

  it('valida evidencia completa, sincronización del participante y duplicados antes del reporte', async () => {
    // ARRANGE
    const missingEvidence = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    const missingPerson = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    vi.mocked(missingPerson.prisma.client.usuario.findUnique).mockResolvedValue(null as never);
    const duplicate = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    duplicate.mocks.findExistingException.mockResolvedValue({ id_excepcion: 'existing' });
    const evidence = { id_usuario: attendee, hito: 'entrada' as const, motivo: 'Motivo', testigo: 'Testigo', evidencia: 'Evidencia' };

    // ACT + ASSERT
    await expect(missingEvidence.service.reportException(session, activityId, { ...evidence, motivo: ' ' })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'EVIDENCIA_INCOMPLETA' }),
    });
    await expect(missingPerson.service.reportException(session, activityId, evidence)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'PARTICIPANTE_NO_ENCONTRADO' }),
    });
    await expect(duplicate.service.reportException(session, activityId, evidence)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'HITO_YA_REPORTADO' }),
    });
  });

  it('no reporta salida excepcional sin entrada y traduce colisión concurrente a duplicado', async () => {
    // ARRANGE
    const noEntry = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    const concurrent = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });
    const uniqueError = Object.assign(new Error('unique constraint'), { code: 'P2002' });
    concurrent.mocks.createException.mockRejectedValue(uniqueError);
    const input = { id_usuario: attendee, hito: 'entrada' as const, motivo: 'Motivo', testigo: 'Testigo', evidencia: 'Evidencia' };
    noEntry.mocks.findExistingException.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

    // ACT + ASSERT
    await expect(noEntry.service.reportException(session, activityId, { ...input, hito: 'salida' })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ENTRADA_REQUERIDA' }),
    });
    await expect(concurrent.service.reportException(session, activityId, input)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'HITO_YA_REPORTADO' }),
    });
  });

  it('al cerrar acredita solo a quien tiene entrada y salida aprobadas y penaliza la ausencia sin incidencias', async () => {
    // ARRANGE
    const now = Date.now();
    const completed = '96d0fe3b-fc9e-46d0-9c43-e3a3f9f8a652';
    const absent = 'f982fc9e-9dd9-47d8-9dd0-43efaf6ba85a';
    const rejectedEvidence = 'b234d6ac-7a4a-41c2-942a-398b3aee1154';
    const { service, mocks, prisma } = setup({
      findActivity: vi.fn().mockResolvedValue({
        id_actividad: activityId,
        id_organizador_actual: owner,
        estado: 'publicada',
        contenido_aprobado_json: { inicio_previsto: new Date(now - 7200_000).toISOString(), fin_previsto: new Date(now - 60_000).toISOString() },
        propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 7200_000), fin_previsto: new Date(now - 60_000) },
      }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: new Date(now) }),
      registrationsRoster: vi.fn().mockResolvedValue([
        { id_usuario: completed, estado: 'activa' },
        { id_usuario: absent, estado: 'activa' },
        { id_usuario: rejectedEvidence, estado: 'activa' },
      ]),
      reputation: vi.fn().mockResolvedValue(undefined),
    });
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: completed, hito: 'entrada', estado: 'aprobada', reportada_en: new Date(now - 1000) },
      { id_usuario: completed, hito: 'salida', estado: 'aprobada', reportada_en: new Date(now) },
      { id_usuario: rejectedEvidence, hito: 'entrada', estado: 'rechazada', reportada_en: new Date(now) },
    ] as never);

    // ACT
    const result = await service.close(session, activityId);

    // ASSERT
    expect(result).toMatchObject({ cerrada: true, participaciones_completas: 1, inasistencias: 2, incidencias_pendientes: 0 });
    expect(mocks.reputation).toHaveBeenCalledTimes(3);
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({ id_usuario: completed, tipo: 'participacion', puntos_delta: 10, estrellas_delta_tenths: 5 }));
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({ id_usuario: absent, tipo: 'inasistencia', puntos_delta: -5, estrellas_delta_tenths: -10 }));
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({ id_usuario: rejectedEvidence, tipo: 'inasistencia' }));
  });

  it('permite finalizar antes del fin previsto, envía los resultados por persona a revisión y no premia mientras estén pendientes', async () => {
    // ARRANGE
    const now = Date.now();
    const { service, prisma, mocks } = setup({
      findActivity: vi.fn().mockResolvedValue({
        id_actividad: activityId, id_organizador_actual: owner, estado: 'publicada',
        contenido_aprobado_json: { inicio_previsto: new Date(now - 60_000).toISOString(), fin_previsto: new Date(now + 3600_000).toISOString() },
        propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 60_000), fin_previsto: new Date(now + 3600_000) },
      }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });
    vi.mocked(prisma.client.registroQrAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada' }, { id_usuario: attendee, hito: 'salida' },
    ] as never);
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'finalizacion', resultado_finalizacion: 'participacion_completa', estado: 'pendiente' },
    ] as never);

    // ACT
    const result = await service.finalizeEarly(session, activityId, {
      testigo: 'Organizadora',
      evidencia_grupal: 'Se completó la limpieza del espacio y se separaron los residuos.',
      resultados: [{ id_usuario: attendee, resultado: 'participacion_completa' }],
    });

    // ASSERT
    expect(result).toMatchObject({ finalizada: true, revision_pendiente: 1, incidencias_pendientes: 1 });
    expect(mocks.createException).toHaveBeenCalledWith({ data: expect.objectContaining({
      id_usuario: attendee, hito: 'finalizacion', resultado_finalizacion: 'participacion_completa',
    }) });
    expect(mocks.reputation).not.toHaveBeenCalled();
    expect(prisma.client.$transaction).toHaveBeenCalled();
  });

  it('valida que el reporte de finalización coincida con la lista y con los hitos confirmados', async () => {
    // ARRANGE
    const withOpenSession = () => setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });
    const noSession = setup({ findAttendanceSession: vi.fn().mockResolvedValue(null) });
    const incomplete = withOpenSession();
    const pendingEvidence = withOpenSession();
    vi.mocked(pendingEvidence.prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada', estado: 'pendiente' },
    ] as never);
    const missingEntry = withOpenSession();
    const missingExit = withOpenSession();
    vi.mocked(missingExit.prisma.client.registroQrAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada' },
    ] as never);
    const falseAbsence = withOpenSession();
    vi.mocked(falseAbsence.prisma.client.registroQrAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada' },
    ] as never);
    const validEntry = { id_usuario: attendee, resultado: 'asistencia_sin_actividad' as const };
    const completeParticipation = { id_usuario: attendee, resultado: 'participacion_completa' as const };
    const absence = { id_usuario: attendee, resultado: 'inasistencia_confirmada' as const };
    const report = { testigo: 'Organizadora', evidencia_grupal: 'Se verificó el resultado con las personas inscritas.' };

    // ACT + ASSERT
    await expect(noSession.service.finalizeEarly(session, activityId, { ...report, resultados: [validEntry] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ASISTENCIA_NO_ABIERTA' }),
    });
    await expect(incomplete.service.finalizeEarly(session, activityId, { ...report, resultados: [] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'REPORTE_INCOMPLETO' }),
    });
    await expect(pendingEvidence.service.finalizeEarly(session, activityId, { ...report, resultados: [validEntry] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ASISTENCIA_PENDIENTE' }),
    });
    await expect(missingEntry.service.finalizeEarly(session, activityId, { ...report, resultados: [validEntry] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ENTRADA_REQUERIDA' }),
    });
    await expect(missingExit.service.finalizeEarly(session, activityId, { ...report, resultados: [completeParticipation] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'SALIDA_REQUERIDA' }),
    });
    await expect(falseAbsence.service.finalizeEarly(session, activityId, { ...report, resultados: [absence] })).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'PRESENCIA_REGISTRADA' }),
    });
  });

  it('traduce a conflicto un reporte de finalización duplicado por concurrencia', async () => {
    // ARRANGE
    const { service, prisma, mocks } = setup({
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }),
    });
    vi.mocked(prisma.client.registroQrAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada' },
    ] as never);
    mocks.createException.mockRejectedValue(Object.assign(new Error('unique constraint'), { code: 'P2002' }));

    // ACT + ASSERT
    await expect(service.finalizeEarly(session, activityId, {
      testigo: 'Organizadora', evidencia_grupal: 'Se validó el cierre de la actividad.',
      resultados: [{ id_usuario: attendee, resultado: 'asistencia_sin_actividad' }],
    })).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'REPORTE_YA_ENVIADO' }) });
  });

  it('al aprobar solo asistencia resta 2 puntos y conserva las estrellas', async () => {
    // ARRANGE
    const now = Date.now();
    const { service, prisma, mocks } = setup({
      findActivity: vi.fn().mockResolvedValue({
        id_actividad: activityId, id_organizador_actual: owner, estado: 'finalizada',
        contenido_aprobado_json: { inicio_previsto: new Date(now - 7200_000).toISOString(), fin_previsto: new Date(now + 3600_000).toISOString() },
        propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 7200_000), fin_previsto: new Date(now + 3600_000) },
      }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: new Date(now) }),
    });
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'finalizacion', resultado_finalizacion: 'asistencia_sin_actividad', estado: 'aprobada' },
    ] as never);

    // ACT
    await service.close(session, activityId);

    // ASSERT
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({
      id_usuario: attendee, tipo: 'asistencia_sin_actividad', puntos_delta: -2, estrellas_delta_tenths: 0,
    }));
  });

  it('liquida inasistencia confirmada una sola vez y omite finalizaciones sin aprobación o resultado', async () => {
    // ARRANGE
    const now = Date.now();
    const absent = 'f982fc9e-9dd9-47d8-9dd0-43efaf6ba85a';
    const rejected = 'b234d6ac-7a4a-41c2-942a-398b3aee1154';
    const noOutcome = '96d0fe3b-fc9e-46d0-9c43-e3a3f9f8a652';
    const { service, prisma, mocks } = setup({
      findActivity: vi.fn().mockResolvedValue({
        id_actividad: activityId, id_organizador_actual: owner, estado: 'finalizada',
        contenido_aprobado_json: { inicio_previsto: new Date(now - 7200_000).toISOString(), fin_previsto: new Date(now - 60_000).toISOString() },
        propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 7200_000), fin_previsto: new Date(now - 60_000) },
      }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: new Date(now) }),
      registrationsRoster: vi.fn().mockResolvedValue([
        { id_usuario: absent, estado: 'activa' }, { id_usuario: rejected, estado: 'activa' }, { id_usuario: noOutcome, estado: 'activa' },
      ]),
    });
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: absent, hito: 'finalizacion', estado: 'aprobada', resultado_finalizacion: 'inasistencia_confirmada' },
      { id_usuario: rejected, hito: 'finalizacion', estado: 'rechazada', resultado_finalizacion: 'participacion_completa' },
      { id_usuario: noOutcome, hito: 'finalizacion', estado: 'aprobada', resultado_finalizacion: null },
    ] as never);

    // ACT
    const result = await service.close(session, activityId);

    // ASSERT
    expect(result).toMatchObject({ inasistencias: 1, participaciones_completas: 0, incidencias_pendientes: 0 });
    expect(mocks.reputation).toHaveBeenCalledOnce();
    expect(mocks.reputation).toHaveBeenCalledWith(expect.objectContaining({
      id_usuario: absent, tipo: 'inasistencia', puntos_delta: -5, estrellas_delta_tenths: -10,
    }));
  });

  it('no aplica sanción mientras haya una incidencia excepcional pendiente', async () => {
    // ARRANGE
    const now = Date.now();
    const { service, prisma, mocks } = setup({
      findActivity: vi.fn().mockResolvedValue({
        id_actividad: activityId, id_organizador_actual: owner, estado: 'publicada',
        contenido_aprobado_json: { inicio_previsto: new Date(now - 7200_000).toISOString(), fin_previsto: new Date(now - 60_000).toISOString() },
        propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 7200_000), fin_previsto: new Date(now - 60_000) },
      }),
      findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: new Date(now) }),
      registrationsRoster: vi.fn().mockResolvedValue([{ id_usuario: attendee, estado: 'activa' }]),
    });
    vi.mocked(prisma.client.excepcionAsistencia.findMany).mockResolvedValue([
      { id_usuario: attendee, hito: 'entrada', estado: 'pendiente', reportada_en: new Date(now) },
    ] as never);

    // ACT
    const result = await service.close(session, activityId);

    // ASSERT
    expect(result).toMatchObject({ cerrada: true, incidencias_pendientes: 1, inasistencias: 0 });
    expect(mocks.reputation).not.toHaveBeenCalled();
  });

  it('bloquea el cierre de una actividad cancelada, sin sesión o sin reporte de finalización', async () => {
    // ARRANGE
    const now = Date.now();
    const cancelled = setup({ findActivity: vi.fn().mockResolvedValue({
      id_actividad: activityId, id_organizador_actual: owner, estado: 'cancelada',
      contenido_aprobado_json: {}, propuesta: { titulo: 'Actividad', inicio_previsto: new Date(now - 60_000), fin_previsto: new Date(now) },
    }) });
    const noSession = setup({ findAttendanceSession: vi.fn().mockResolvedValue(null) });
    const stillOpen = setup({ findAttendanceSession: vi.fn().mockResolvedValue({ id_actividad: activityId, cerrada_en: null }) });

    // ACT + ASSERT
    await expect(cancelled.service.close(session, activityId)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ACTIVIDAD_CANCELADA' }),
    });
    await expect(noSession.service.close(session, activityId)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ASISTENCIA_NO_ABIERTA' }),
    });
    await expect(stillOpen.service.close(session, activityId)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'REPORTE_FINALIZACION_REQUERIDO' }),
    });
  });
});
