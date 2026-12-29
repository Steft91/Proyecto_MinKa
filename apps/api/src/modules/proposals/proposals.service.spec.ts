import { BadRequestException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ProposalsService } from './proposals.service.js';

const ownerId = 'cc6f4fbf-eab2-4af4-b792-c56764bd3956';
const session: SesionActual = {
  id_usuario: ownerId,
  correo: 'ciudadano@example.invalid',
  correo_verificado: true,
  perfil_completo: true,
  mayor_edad: true,
  estado: 'activo',
  roles: ['ciudadano'],
  puntos: 0,
  estrellas: 5,
};

function content() {
  const start = new Date(Date.now() + 7 * 86400000);
  const end = new Date(start.getTime() + 2 * 3600000);
  return {
    categoria_codigo: 'reciclaje',
    titulo: 'Reciclaje comunitario',
    descripcion: 'Jornada para recuperar espacios comunes.',
    finalidad_comunitaria: 'Mejorar el entorno del barrio.',
    direccion_lugar: 'La Mena 2',
    latitud_lugar: -0.25,
    longitud_lugar: -78.56,
    inicio_previsto: start.toISOString(),
    fin_previsto: end.toISOString(),
    cupo_maximo: 12,
  };
}

function proposalRow(overrides: Record<string, unknown> = {}) {
  const input = content();
  return {
    id_propuesta: 'c5ce9413-10dd-4db2-a04f-401bcb87b95c',
    id_proponente: ownerId,
    estado: 'pendiente_evaluacion',
    version_actual: 1,
    creada_en: new Date('2026-12-01T12:00:00.000Z'),
    ...input,
    latitud_lugar: { toNumber: () => input.latitud_lugar },
    longitud_lugar: { toNumber: () => input.longitud_lugar },
    inicio_previsto: new Date(input.inicio_previsto),
    fin_previsto: new Date(input.fin_previsto),
    categoria: { id_categoria: 'category-1', codigo: 'reciclaje', habilitada: true },
    actividad: null,
    propuesta_origen: null,
    ...overrides,
  };
}

function setup(options: { previous?: unknown; row?: ReturnType<typeof proposalRow>; denyPropose?: boolean; categoryEnabled?: boolean } = {}) {
  const row = options.row ?? proposalRow();
  const mocks = {
    assertCanPropose: vi.fn(() => {
      if (options.denyPropose) throw new ForbiddenException({ mensaje: 'Reputación insuficiente.' });
    }),
    assertWithin: vi.fn(),
    auditRecord: vi.fn(),
    findPrevious: vi.fn().mockImplementation((args: { where?: Record<string, unknown> }) =>
      args.where?.id_proponente_clave_creacion ? options.previous ?? null : row),
    findAuthorized: vi.fn().mockResolvedValue(row),
    findMine: vi.fn().mockResolvedValue([row]),
    findAuditHistory: vi.fn().mockResolvedValue([]),
    createProposal: vi.fn().mockResolvedValue(row),
    updateProposal: vi.fn().mockResolvedValue(row),
    enqueueEvaluation: vi.fn(),
  };
  const currentUser = vi.fn().mockResolvedValue({
    id_usuario: ownerId,
    correo: session.correo,
    correo_verificado: true,
    perfil_completo: true,
    estado: 'activo',
    puntos: 0,
    estrellas: { toNumber: () => 5 },
    persona: { fecha_nacimiento: new Date('1990-04-12T00:00:00.000Z') },
    roles: [{ rol: { nombre: 'ciudadano' } }],
  });
  const categoryFindUnique = vi.fn().mockResolvedValue({ id_categoria: 'category-1', habilitada: options.categoryEnabled ?? true });
  const evaluationFindMany = vi.fn().mockResolvedValue([]);
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    usuario: {
      findUnique: currentUser,
    },
    propuesta: {
      findUnique: mocks.findPrevious,
      count: vi.fn().mockResolvedValue(0),
      create: mocks.createProposal,
      update: mocks.updateProposal,
    },
    categoriaActividad: {
      findUnique: categoryFindUnique,
    },
    solicitudEvaluacion: { upsert: mocks.enqueueEvaluation },
  };
  const prisma = {
    client: {
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
      usuario: transaction.usuario,
      propuesta: {
        findUnique: mocks.findAuthorized,
        findMany: mocks.findMine,
      },
      registroAuditoria: { findMany: mocks.findAuditHistory },
      evaluacionIa: { findMany: evaluationFindMany },
    },
  };
  const neighborhood = { assertWithin: mocks.assertWithin };
  const audit = { record: mocks.auditRecord };
  const access = { assertCanPropose: mocks.assertCanPropose };
  const service = new ProposalsService(prisma as never, access as never, neighborhood as never, audit as never);
  return { service, mocks, transaction, currentUser, categoryFindMany: categoryFindUnique, evaluationFindMany };
}

describe('ProposalsService', () => {
  it('crea una propuesta, encola su evaluación y registra auditoría', async () => {
    // ARRANGE
    const { service, mocks, transaction } = setup();
    const body = content();
    const key = '00000000-0000-4000-8000-000000000001';

    // ACT
    const result = await service.create(session, body, key);

    // ASSERT
    expect(result).toMatchObject({
      id_propuesta: 'c5ce9413-10dd-4db2-a04f-401bcb87b95c',
      id_proponente: ownerId,
      estado: 'pendiente_evaluacion',
      categoria_codigo: 'reciclaje',
    });
    expect(mocks.assertCanPropose).toHaveBeenCalledOnce();
    expect(mocks.assertWithin).toHaveBeenCalledWith(body.latitud_lugar, body.longitud_lugar);
    expect(transaction.propuesta.create).toHaveBeenCalledOnce();
    expect(mocks.enqueueEvaluation).toHaveBeenCalledOnce();
    expect(mocks.auditRecord).toHaveBeenCalledWith(expect.objectContaining({ accion: 'propuesta_creada' }), transaction);
  });

  it('rechaza una clave de creación que no sea UUID antes de abrir transacción', async () => {
    // ARRANGE
    const { service } = setup();

    // ACT + ASSERT
    await expect(service.create(session, content(), 'clave-invalida')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('impide reutilizar una clave idempotente para contenido diferente', async () => {
    // ARRANGE
    const body = content();
    const { service, mocks } = setup({
      previous: {
        ...proposalRow(),
        id_propuesta_origen: null,
        solicitudes_evaluacion: [{ contenido_json: { ...body, titulo: 'Otra propuesta' } }],
      },
    });

    // ACT + ASSERT
    await expect(service.create(
      session,
      body,
      '00000000-0000-4000-8000-000000000001',
    )).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'CLAVE_REUTILIZADA' }),
    });
    expect(mocks.createProposal).not.toHaveBeenCalled();
  });

  it('devuelve la propuesta existente al reintentar la misma clave y el mismo contenido', async () => {
    // ARRANGE
    const body = content();
    const existing = {
      ...proposalRow(), id_propuesta_origen: null,
      solicitudes_evaluacion: [{ contenido_json: { ...body } }],
    };
    const { service, mocks } = setup({ previous: existing });

    // ACT
    const result = await service.create(session, body, '00000000-0000-4000-8000-000000000001');

    // ASSERT
    expect(result.id_proponente).toBe(ownerId);
    expect(mocks.createProposal).not.toHaveBeenCalled();
    expect(mocks.enqueueEvaluation).not.toHaveBeenCalled();
    expect(mocks.auditRecord).not.toHaveBeenCalled();
  });

  it('rechaza crear una propuesta si la categoría fue deshabilitada', async () => {
    // ARRANGE
    const { service, mocks } = setup({ categoryEnabled: false });

    // ACT + ASSERT
    await expect(service.create(session, content())).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'CATEGORIA_NO_DISPONIBLE' }),
    });
    expect(mocks.createProposal).not.toHaveBeenCalled();
  });

  it('crea una propuesta vinculada a la original cuando no hay reprogramación pendiente', async () => {
    // ARRANGE
    const { service, mocks, transaction } = setup();
    const linkedContent = content();

    // ACT
    const result = await service.createLinked(
      transaction as never, session, linkedContent,
      { proposalId: 'activity-proposal-1', reason: 'El espacio estará cerrado.' },
      '00000000-0000-4000-8000-000000000021',
    );

    // ASSERT
    expect(result.estado).toBe('pendiente_evaluacion');
    expect(transaction.propuesta.count).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_propuesta_origen: 'activity-proposal-1', estado: { in: ['pendiente_evaluacion', 'en_revision'] } },
    }));
    expect(mocks.createProposal).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ id_propuesta_origen: 'activity-proposal-1' }),
    }));
    expect(mocks.auditRecord).toHaveBeenCalledWith(expect.objectContaining({ motivo: 'El espacio estará cerrado.' }), transaction);
  });

  it('impide abrir una segunda reprogramación mientras otra sigue pendiente', async () => {
    // ARRANGE
    const { service, transaction, mocks } = setup();
    vi.mocked(transaction.propuesta.count).mockResolvedValue(1);

    // ACT + ASSERT
    await expect(service.createLinked(
      transaction as never, session, content(),
      { proposalId: 'activity-proposal-1', reason: 'Cambio de horario.' },
      '00000000-0000-4000-8000-000000000022',
    )).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'REPROGRAMACION_PENDIENTE' }) });
    expect(mocks.createProposal).not.toHaveBeenCalled();
  });

  it('compara el reintento idempotente con los campos publicados si no existe snapshot de evaluación', async () => {
    // ARRANGE
    const input = content();
    const prior = proposalRow({
      inicio_previsto: new Date(input.inicio_previsto),
      fin_previsto: new Date(input.fin_previsto),
      id_propuesta_origen: null,
      solicitudes_evaluacion: [],
    });
    const { service, mocks } = setup({ previous: prior });

    // ACT
    const result = await service.create(session, input, '00000000-0000-4000-8000-000000000023');

    // ASSERT
    expect(result.id_proponente).toBe(ownerId);
    expect(mocks.createProposal).not.toHaveBeenCalled();
  });

  it('rechaza fechas donde el fin no ocurre después del inicio', () => {
    // ARRANGE
    const { service } = setup();
    const start = new Date(Date.now() + 86400000).toISOString();

    // ACT + ASSERT
    expect(() => service.validateObjectiveFields({
      ...content(),
      inicio_previsto: start,
      fin_previsto: start,
    })).toThrow(UnprocessableEntityException);
  });

  it('devuelve solo las propuestas de la sesión autenticada', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    const result = await service.getMine(session);

    // ASSERT
    expect(mocks.findMine).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_proponente: ownerId },
    }));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id_proponente: ownerId, titulo: 'Reciclaje comunitario' });
  });

  it('expone el detalle de la propuesta propia con su actividad publicada', async () => {
    // ARRANGE
    const row = proposalRow({ actividad: {
      id_actividad: 'activity-1', estado: 'publicada', motivo_cancelacion: null,
    } });
    const { service } = setup({ row });

    // ACT
    const result = await service.getByIdAuthorized(session, row.id_propuesta);

    // ASSERT
    expect(result.actividad).toEqual({
      id_actividad: 'activity-1', estado: 'publicada', motivo_cancelacion: null,
    });
    expect(result.titulo).toBe('Reciclaje comunitario');
  });

  it('convierte registros de auditoría en el historial visible de la propuesta', async () => {
    // ARRANGE
    const entry = {
      id_auditoria: 'audit-1',
      accion: 'propuesta_creada',
      ocurrido_en: new Date('2026-12-10T12:00:00.000Z'),
      estado_anterior: null,
      estado_nuevo: 'pendiente_evaluacion',
      motivo: null,
      metadatos_json: { version_propuesta: 1 },
      evento_clave: 'propuesta:c5ce9413-10dd-4db2-a04f-401bcb87b95c:v1:creada',
    };
    const { service, mocks } = setup();
    mocks.findAuditHistory.mockResolvedValue([entry]);

    // ACT
    const result = await service.getHistory(session, 'c5ce9413-10dd-4db2-a04f-401bcb87b95c');

    // ASSERT
    expect(result).toEqual([{
      id_evento: 'audit-1',
      accion: 'propuesta_creada',
      ocurrido_en: entry.ocurrido_en.toISOString(),
      version_propuesta: 1,
      estado_anterior: null,
      estado_nuevo: 'pendiente_evaluacion',
      motivo: null,
    }]);
  });

  it('recupera versión de evaluaciones históricas y tolera claves y estados heredados inválidos', async () => {
    // ARRANGE
    const evaluationId = '00000000-0000-4000-8000-000000000099';
    const { service, mocks, evaluationFindMany } = setup();
    const date = new Date('2026-12-10T12:00:00.000Z');
    mocks.findAuditHistory.mockResolvedValue([
      { id_auditoria: 'legacy', accion: 'evaluacion_aplicada', ocurrido_en: date, estado_anterior: 'estado_antiguo', estado_nuevo: 'aprobada', motivo: null, metadatos_json: null, evento_clave: `evaluacion:${evaluationId}:aplicada` },
      { id_auditoria: 'bad-key', accion: 'evaluacion_aplicada', ocurrido_en: date, estado_anterior: null, estado_nuevo: 'otro_estado', motivo: null, metadatos_json: null, evento_clave: 'evaluacion:no-es-uuid:aplicada' },
      { id_auditoria: 'versioned', accion: 'propuesta_editada', ocurrido_en: date, estado_anterior: null, estado_nuevo: 'pendiente_evaluacion', motivo: 'Edición', metadatos_json: { version_propuesta: 4 }, evento_clave: 'propuesta:proposal-1:edicion' },
    ]);
    evaluationFindMany.mockResolvedValue([{ id_evaluacion: evaluationId, version_propuesta: 2 }]);

    // ACT
    const result = await service.getHistory(session, 'proposal-1');

    // ASSERT
    expect(evaluationFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id_propuesta: 'proposal-1', id_evaluacion: { in: [evaluationId] } } }));
    expect(result).toMatchObject([
      { id_evento: 'legacy', version_propuesta: 2, estado_anterior: null, estado_nuevo: 'aprobada' },
      { id_evento: 'bad-key', version_propuesta: null, estado_anterior: null, estado_nuevo: null },
      { id_evento: 'versioned', version_propuesta: 4, estado_anterior: null, estado_nuevo: 'pendiente_evaluacion' },
    ]);
  });

  it('evita consultar evaluaciones heredadas cuando el historial está vacío', async () => {
    // ARRANGE
    const { service, evaluationFindMany } = setup();

    // ACT
    const result = await service.getHistory(session, 'proposal-1');

    // ASSERT
    expect(result).toEqual([]);
    expect(evaluationFindMany).not.toHaveBeenCalled();
  });

  it('reenvía a evaluación una propuesta propia que sigue pendiente', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    await service.submitForEvaluation(session, 'c5ce9413-10dd-4db2-a04f-401bcb87b95c');

    // ASSERT
    expect(mocks.enqueueEvaluation).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_propuesta_version_propuesta: {
        id_propuesta: 'c5ce9413-10dd-4db2-a04f-401bcb87b95c', version_propuesta: 1,
      } },
    }));
  });

  it('explica por qué una sesión activa no puede proponer', async () => {
    // ARRANGE
    const { service } = setup({ denyPropose: true });

    // ACT
    const result = await service.eligibility(session);

    // ASSERT
    expect(result).toEqual({ puede_proponer: false, motivo: 'Reputación insuficiente.' });
  });

  it('propaga errores que no son de elegibilidad y detecta una cuenta eliminada', async () => {
    // ARRANGE
    const unexpected = setup();
    unexpected.mocks.assertCanPropose.mockImplementation(() => { throw new Error('fallo inesperado'); });
    const missing = setup();
    missing.currentUser.mockResolvedValue(null);

    // ACT + ASSERT
    await expect(unexpected.service.eligibility(session)).rejects.toThrow('fallo inesperado');
    await expect(missing.service.eligibility(session)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'NO_AUTENTICADO' }),
    });
  });

  it('no revela propuestas de otra persona', async () => {
    // ARRANGE
    const { service } = setup({ row: proposalRow({ id_proponente: 'otro-usuario' }) });

    // ACT + ASSERT
    await expect(service.getByIdAuthorized(session, 'proposal-1')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'PROPUESTA_AJENA' }),
    });
  });

  it('acepta ediciones de formato que no cambian el contenido sin crear otra versión', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    const result = await service.updateOwned(session, 'proposal-1', {
      version_propuesta: 1,
      cambios: { titulo: '  Reciclaje comunitario  ' },
    });

    // ASSERT
    expect(result.titulo).toBe('Reciclaje comunitario');
    expect(mocks.updateProposal).not.toHaveBeenCalled();
    expect(mocks.enqueueEvaluation).not.toHaveBeenCalled();
  });

  it('guarda una corrección tipográfica de espacios sin crear una nueva evaluación', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    await service.updateOwned(session, 'proposal-1', {
      version_propuesta: 1,
      cambios: { titulo: 'Reciclaje  comunitario' },
    });

    // ASSERT
    expect(mocks.updateProposal).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ titulo: 'Reciclaje  comunitario', version_actual: 1, estado: 'pendiente_evaluacion' }),
    }));
    expect(mocks.enqueueEvaluation).not.toHaveBeenCalled();
    expect(mocks.auditRecord).toHaveBeenCalledWith(expect.objectContaining({ motivo: 'Se corrigió el formato del texto.' }), expect.any(Object));
  });

  it('crea nueva versión y reencola evaluación cuando cambia contenido sustantivo', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT
    await service.updateOwned(session, 'proposal-1', {
      version_propuesta: 1,
      cambios: { descripcion: 'Nueva descripción con información adicional.' },
    });

    // ASSERT
    expect(mocks.updateProposal).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_propuesta: 'proposal-1' },
      data: expect.objectContaining({ version_actual: 2, estado: 'pendiente_evaluacion' }),
    }));
    expect(mocks.enqueueEvaluation).toHaveBeenCalledOnce();
    expect(mocks.auditRecord).toHaveBeenCalledWith(expect.objectContaining({ accion: 'propuesta_editada' }), expect.any(Object));
  });

  it('rechaza una edición con versión vieja antes de escribir', async () => {
    // ARRANGE
    const { service, mocks } = setup();

    // ACT + ASSERT
    await expect(service.updateOwned(session, 'proposal-1', {
      version_propuesta: 4, cambios: { descripcion: 'Texto nuevo.' },
    })).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'VERSION_DESACTUALIZADA' }) });
    expect(mocks.updateProposal).not.toHaveBeenCalled();
  });

  it('bloquea la edición de propuesta ajena y la edición de una actividad publicada', async () => {
    // ARRANGE
    const foreign = setup({ row: proposalRow({ id_proponente: 'otro-usuario' }) });
    const published = setup({ row: proposalRow({ actividad: { id_actividad: 'activity-1', estado: 'publicada' } }) });
    const edit = { version_propuesta: 1, cambios: { descripcion: 'Cambio sustantivo.' } };

    // ACT + ASSERT
    await expect(foreign.service.updateOwned(session, 'proposal-1', edit)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'PROPUESTA_AJENA' }),
    });
    await expect(published.service.updateOwned(session, 'proposal-1', edit)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'PROPUESTA_NO_EDITABLE' }),
    });
    expect(foreign.mocks.updateProposal).not.toHaveBeenCalled();
    expect(published.mocks.updateProposal).not.toHaveBeenCalled();
  });
});
