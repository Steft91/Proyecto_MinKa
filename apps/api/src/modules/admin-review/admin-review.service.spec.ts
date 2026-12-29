import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { PropuestaEvaluable, SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AdminReviewService } from './admin-review.service.js';

const ownerId = 'cc6f4fbf-eab2-4af4-b792-c56764bd3956';
const session: SesionActual = {
  id_usuario: 'd51280ed-9978-49c1-b57f-58487e78cd60',
  correo: 'admin@example.invalid',
  correo_verificado: true,
  perfil_completo: true,
  mayor_edad: true,
  estado: 'activo',
  roles: ['administrador'],
  puntos: 0,
  estrellas: 5,
};
const evaluable: PropuestaEvaluable = {
  id_propuesta: 'c5ce9413-10dd-4db2-a04f-401bcb87b95c',
  version_actual: 1,
  categoria_codigo: 'reciclaje',
  titulo: 'Reciclaje comunitario',
  descripcion: 'Jornada para recuperar espacios comunes.',
  finalidad_comunitaria: 'Mejorar el entorno del barrio.',
  direccion_lugar: 'La Mena 2',
  latitud_lugar: -0.25,
  longitud_lugar: -78.56,
  inicio_previsto: new Date(Date.now() + 7 * 86400000).toISOString(),
  fin_previsto: new Date(Date.now() + 7 * 86400000 + 7200000).toISOString(),
  cupo_maximo: 12,
};

function publicationSetup(overrides: Record<string, unknown> = {}) {
  const activity = { id_actividad: 'activity-1', estado: 'publicada' };
  const row = {
    id_propuesta: evaluable.id_propuesta,
    id_proponente: ownerId,
    estado: 'aprobada',
    version_actual: 1,
    categoria: { habilitada: true },
    actividad: null,
    id_propuesta_origen: null,
    propuesta_origen: null,
    ...overrides,
  };
  const mocks = {
    assertCanPropose: vi.fn(),
    toEvaluable: vi.fn().mockReturnValue(evaluable),
    getAccountSession: vi.fn().mockResolvedValue({ ...session, id_usuario: ownerId, roles: ['ciudadano'] }),
    validateObjectiveFields: vi.fn(),
    createActivity: vi.fn().mockResolvedValue(activity),
    findOriginActivity: vi.fn().mockResolvedValue({
      id_actividad: 'origin-activity', estado: 'publicada',
      contenido_aprobado_json: { inicio_previsto: '2027-01-01T15:00:00.000Z', fin_previsto: '2027-01-01T17:00:00.000Z' },
    }),
    updateActivity: vi.fn().mockResolvedValue(activity),
    findRegistrations: vi.fn().mockResolvedValue([{ id_usuario: ownerId, id_inscripcion: 'registration-1' }]),
    recordAudit: vi.fn(),
    enqueueNotification: vi.fn(),
  };
  const tx = { actividad: { create: mocks.createActivity, findUnique: mocks.findOriginActivity, update: mocks.updateActivity }, inscripcion: { findMany: mocks.findRegistrations } };
  const service = new AdminReviewService(
    { client: {} } as never,
    { assertCanPropose: mocks.assertCanPropose } as never,
    {
      toEvaluable: mocks.toEvaluable,
      getAccountSession: mocks.getAccountSession,
      validateObjectiveFields: mocks.validateObjectiveFields,
    } as never,
    { record: mocks.recordAudit } as never,
    { enqueue: mocks.enqueueNotification } as never,
  );
  return { service, row, tx, mocks, activity };
}

describe('AdminReviewService: publicación de propuesta aprobada', () => {
  it('publica la actividad, guarda auditoría y notifica a quien propuso', async () => {
    // ARRANGE
    const { service, row, tx, mocks, activity } = publicationSetup();

    // ACT
    const result = await service.createPublishedActivityIfApproved(
      tx as never,
      row as never,
      'Aprobada en revisión.',
      session.id_usuario,
    );

    // ASSERT
    expect(result).toBe(activity);
    expect(mocks.createActivity).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_propuesta: evaluable.id_propuesta,
        id_organizador_actual: ownerId,
        version_publicada: 1,
        estado: 'publicada',
      }),
    });
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'actividad_publicada', estado_nuevo: 'publicada' }),
      tx,
    );
    expect(mocks.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ tipo_evento: 'propuesta_aprobada', id_destinatario: ownerId }),
      tx,
    );
  });

  it('no publica una propuesta que aún no fue aprobada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({ estado: 'en_revision' });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toMatchObject({
        response: expect.objectContaining({ codigo: 'PROPUESTA_NO_APROBADA' }),
      });
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });

  it('no crea una segunda actividad para una propuesta ya publicada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({
      actividad: { id_actividad: 'already-published' },
    });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toBeInstanceOf(ConflictException);
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });

  it('rechaza la publicación si la categoría dejó de estar habilitada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({ categoria: { habilitada: false } });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });

  it('reprograma la actividad original, guarda el horario anterior y notifica a las personas inscritas', async () => {
    // ARRANGE
    const originStart = '2027-01-01T15:00:00.000Z';
    const originEnd = '2027-01-01T17:00:00.000Z';
    const { service, tx, mocks, row, activity } = publicationSetup({
      id_propuesta_origen: 'origin-proposal',
      propuesta_origen: { inicio_previsto: new Date(originStart), fin_previsto: new Date(originEnd) },
    });

    // ACT
    const result = await service.createPublishedActivityIfApproved(tx as never, row as never, 'Cambio por clima.', session.id_usuario);

    // ASSERT
    expect(result).toBe(activity);
    expect(mocks.findOriginActivity).toHaveBeenCalledWith({ where: { id_propuesta: 'origin-proposal' } });
    expect(mocks.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_actividad: 'origin-activity' },
      data: expect.objectContaining({ version_publicada: { increment: 1 }, horario_anterior_json: { inicio_previsto: originStart, fin_previsto: originEnd } }),
    }));
    expect(mocks.createActivity).not.toHaveBeenCalled();
    expect(mocks.findRegistrations).toHaveBeenCalledOnce();
    expect(mocks.enqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ tipo_evento: 'actividad_reprogramada', id_inscripcion: 'registration-1' }), tx);
  });

  it('no reprograma si la actividad original ya no está publicada', async () => {
    // ARRANGE
    const { service, tx, mocks, row } = publicationSetup({
      id_propuesta_origen: 'origin-proposal',
      actividad: null,
    });
    mocks.findOriginActivity.mockResolvedValue({ id_actividad: 'origin-activity', estado: 'cancelada', contenido_aprobado_json: {} });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Cambio de fecha.'))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'ACTIVIDAD_ORIGEN_NO_DISPONIBLE' }) });
    expect(mocks.updateActivity).not.toHaveBeenCalled();
  });
});

function decisionSetup(options: { state?: string; version?: number; previous?: unknown; missing?: boolean } = {}) {
  const proposalRow = {
    id_propuesta: evaluable.id_propuesta,
    id_proponente: ownerId,
    estado: options.state ?? 'en_revision',
    version_actual: options.version ?? 1,
    actividad: null,
    categoria: { habilitada: true },
    propuesta_origen: null,
    evaluaciones: [{ id_evaluacion: 'evaluation-1', version_propuesta: 1 }],
  };
  const findUnique = vi.fn()
    .mockResolvedValueOnce(options.missing ? null : { id_proponente: ownerId })
    .mockResolvedValue(options.missing ? null : proposalRow);
  const revisionFind = vi.fn().mockResolvedValue(options.previous ?? null);
  const revisionCreate = vi.fn().mockResolvedValue({ id_revision: 'revision-1' });
  const update = vi.fn();
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    propuesta: { findUnique, update },
    revisionAdministrativa: { findUnique: revisionFind, create: revisionCreate },
    actividad: { create: vi.fn().mockResolvedValue({ id_actividad: 'activity-1' }) },
  };
  const prisma = { client: { $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx), propuesta: { findMany: vi.fn(), findUnique } } };
  const access = { assertAdmin: vi.fn(), assertCanPropose: vi.fn() };
  const proposals = {
    getCurrentSession: vi.fn().mockResolvedValue(session),
    toEvaluable: vi.fn().mockReturnValue(evaluable),
    getAccountSession: vi.fn().mockResolvedValue({ ...session, id_usuario: ownerId, roles: ['ciudadano'] }),
    validateObjectiveFields: vi.fn(),
  };
  const audit = { record: vi.fn() };
  const notifications = { enqueue: vi.fn() };
  const service = new AdminReviewService(prisma as never, access as never, proposals as never, audit as never, notifications as never);
  return { service, tx, findUnique, revisionFind, revisionCreate, update, access, proposals, audit, notifications };
}

describe('AdminReviewService: decisiones', () => {
  it('rechaza una decisión sin versión o motivo válidos', async () => {
    // ARRANGE
    const { service, tx } = decisionSetup();

    // ACT + ASSERT
    await expect(service.decide(session, evaluable.id_propuesta, { decision: 'aprobar', motivo: ' ', version_propuesta: 1 }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.propuesta.findUnique).not.toHaveBeenCalled();
  });

  it('rechaza si la propuesta desapareció antes de registrar la decisión', async () => {
    // ARRANGE
    const { service } = decisionSetup({ missing: true });

    // ACT + ASSERT
    await expect(service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'No cumple', version_propuesta: 1 }))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza una decisión basada en una versión anterior', async () => {
    // ARRANGE
    const { service } = decisionSetup({ version: 2 });

    // ACT + ASSERT
    await expect(service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'No cumple', version_propuesta: 1 }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'VERSION_DESACTUALIZADA' }) });
  });

  it('rechaza decisiones incompatibles con una resolución ya registrada', async () => {
    // ARRANGE
    const previous = { id_administrador: session.id_usuario, decision: 'rechazada', motivo: 'Otro motivo', id_revision: 'revision-old' };
    const { service, revisionCreate } = decisionSetup({ previous });

    // ACT + ASSERT
    await expect(service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'No cumple', version_propuesta: 1 }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'DECISION_YA_REGISTRADA' }) });
    expect(revisionCreate).not.toHaveBeenCalled();
  });

  it('reproduce la misma decisión de forma idempotente sin crear otra revisión', async () => {
    // ARRANGE
    const previous = { id_administrador: session.id_usuario, decision: 'rechazada', motivo: 'No cumple', id_revision: 'revision-old' };
    const { service, revisionCreate, audit, notifications } = decisionSetup({ previous });

    // ACT
    const result = await service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'No cumple', version_propuesta: 1 });

    // ASSERT
    expect(result).toEqual({ id_revision: 'revision-old', id_propuesta: evaluable.id_propuesta, estado: 'rechazada', id_actividad: null });
    expect(revisionCreate).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.enqueue).not.toHaveBeenCalled();
  });

  it('rechaza la revisión de una propuesta que ya no está en revisión', async () => {
    // ARRANGE
    const { service, revisionCreate } = decisionSetup({ state: 'aprobada' });

    // ACT + ASSERT
    await expect(service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'No cumple', version_propuesta: 1 }))
      .rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'PROPUESTA_NO_REVISABLE' }) });
    expect(revisionCreate).not.toHaveBeenCalled();
  });

  it('rechaza la propuesta, registra decisión y auditoría y notifica al proponente', async () => {
    // ARRANGE
    const { service, revisionCreate, update, audit, notifications } = decisionSetup();

    // ACT
    const result = await service.decide(session, evaluable.id_propuesta, { decision: 'rechazar', motivo: 'La ubicación no es verificable.', version_propuesta: 1 });

    // ASSERT
    expect(result).toEqual({ id_revision: 'revision-1', id_propuesta: evaluable.id_propuesta, estado: 'rechazada', id_actividad: null });
    expect(revisionCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ decision: 'rechazada', id_evaluacion: 'evaluation-1' }) });
    expect(update).toHaveBeenCalledWith({ where: { id_propuesta: evaluable.id_propuesta }, data: { estado: 'rechazada' } });
    expect(audit.record).toHaveBeenCalledOnce();
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({ tipo_evento: 'propuesta_rechazada', id_destinatario: ownerId }), expect.anything());
  });
});

function listingSetup(rows: Array<{ id_propuesta: string }> = [{ id_propuesta: evaluable.id_propuesta }]) {
  const detail = {
    id_propuesta: evaluable.id_propuesta, version_actual: 2,
    evaluaciones: [
      { id_evaluacion: 'old', version_propuesta: 1, resultado: 'favorable' },
      { id_evaluacion: 'current', version_propuesta: 2, resultado: 'requiere_revision', razones: 'Revisar lugar.', respuesta_valida: true, version_politica: 'v1', indicadores_json: {} },
    ],
    solicitudes_evaluacion: [{ version_propuesta: 2, ultimo_error: 'GEMINI_UNAVAILABLE' }],
  };
  const findMany = vi.fn().mockResolvedValue(rows);
  const findUnique = vi.fn().mockResolvedValue(detail);
  const prisma = { client: { propuesta: { findMany, findUnique } } };
  const access = { assertAdmin: vi.fn() };
  const proposals = { getCurrentSession: vi.fn().mockResolvedValue(session), toOwnProposal: vi.fn(() => ({ id_propuesta: evaluable.id_propuesta, estado: 'en_revision' })) };
  const service = new AdminReviewService(prisma as never, access as never, proposals as never, {} as never, {} as never);
  return { service, findMany, findUnique, access, proposals, detail };
}

describe('AdminReviewService: consultas administrativas', () => {
  it('lista propuestas pendientes y adjunta evaluación de la versión actual', async () => {
    // ARRANGE
    const { service, findMany, findUnique, access } = listingSetup();

    // ACT
    const result = await service.listPending(session);

    // ASSERT
    expect(access.assertAdmin).toHaveBeenCalledWith(session);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { estado: 'en_revision' } }));
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id_propuesta: evaluable.id_propuesta } }));
    expect(result[0]).toMatchObject({
      estado: 'en_revision', evaluacion: { id_evaluacion: 'current', resultado: 'requiere_revision' },
      motivo_derivacion: 'GEMINI_UNAVAILABLE',
    });
  });

  it('filtra de las aprobadas por IA las propuestas cuya evaluación vigente no fue favorable', async () => {
    // ARRANGE
    const { service, findMany } = listingSetup([
      { id_propuesta: evaluable.id_propuesta }, { id_propuesta: 'proposal-2' },
    ]);
    findMany.mockResolvedValue([{ id_propuesta: evaluable.id_propuesta }, { id_propuesta: 'proposal-2' }]);
    vi.spyOn(service, 'getDetail').mockImplementation(async (_session, id) => ({
      id_propuesta: id,
      evaluacion: id === evaluable.id_propuesta ? { resultado: 'favorable' } : { resultado: 'requiere_revision' },
    } as never));

    // ACT
    const result = await service.listApprovedByAi(session);

    // ASSERT
    expect(result).toHaveLength(1);
    expect(result[0]?.id_propuesta).toBe(evaluable.id_propuesta);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { estado: 'aprobada' } }));
  });

  it('lanza no encontrada para el detalle de una propuesta inexistente', async () => {
    // ARRANGE
    const { service, findUnique } = listingSetup();
    findUnique.mockResolvedValue(null);

    // ACT + ASSERT
    await expect(service.getDetail(session, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
