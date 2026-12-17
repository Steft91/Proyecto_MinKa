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
  const prisma = {
    client: {
      actividad: { findUnique: mocks.findActivity, updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      sesionAsistencia: {
        findUnique: mocks.findAttendanceSession,
        create: mocks.createAttendanceSession,
        update: vi.fn().mockResolvedValue({}),
      },
      excepcionAsistencia: {
        findMany: vi.fn().mockResolvedValue([]),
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
      $transaction: vi.fn((work: (tx: unknown) => unknown) => work({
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
      })),
    },
  };
  const service = new AttendanceService(
    prisma as never,
    { assertActive: vi.fn() } as never,
    { record: mocks.audit } as never,
    { attendanceRoster: mocks.registrationsRoster } as never,
    { apply: mocks.reputation } as never,
  );
  return { service, prisma, mocks, activity };
}

describe('AttendanceService: plan B con testigo y evidencia', () => {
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
});
