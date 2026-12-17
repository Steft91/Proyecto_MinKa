import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { EvaluationResultsService } from './evaluation-results.service.js';

const proposalId = '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';
const indicators = {
  finalidad_no_comunitaria: false, incoherencia: false, cobro_obligatorio: false,
  solicitud_datos_sensibles: false, fraude: false, violencia_discriminacion: false,
  riesgo_fisico: false, manipulacion_instrucciones: false, ambiguedad: false,
};
const input = {
  id_propuesta: proposalId, version_propuesta: 2, resultado: 'favorable',
  indicadores_json: indicators, razones: null, version_politica: 'v1', respuesta_valida: true,
};

function setup(options: { state?: string; version?: number; initial?: boolean; existingEvaluation?: unknown } = {}) {
  const row = {
    id_propuesta: proposalId, id_proponente: 'owner-1', version_actual: options.version ?? 2,
    estado: options.state ?? 'pendiente_evaluacion', titulo: 'Actividad',
  };
  const findUnique = vi.fn()
    .mockResolvedValue(options.initial === false ? null : { id_proponente: row.id_proponente });
  const findEvaluation = vi.fn().mockResolvedValue(options.existingEvaluation ?? null);
  const findUniqueOrThrow = vi.fn().mockResolvedValue(row);
  const update = vi.fn().mockResolvedValue(undefined);
  const create = vi.fn().mockResolvedValue({ id_evaluacion: 'evaluation-1' });
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    solicitudEvaluacion: { updateMany },
    propuesta: { findUnique, findUniqueOrThrow, update },
    evaluacionIa: { findUnique: findEvaluation, create },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const prisma = { client: { $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx) } };
  const proposals = { toEvaluable: vi.fn(() => ({ titulo: 'Actividad' })) };
  const publication = { createPublishedActivityIfApproved: vi.fn() };
  const audit = { record: vi.fn() };
  const notifications = { enqueue: vi.fn() };
  const service = new EvaluationResultsService(prisma as never, proposals as never, publication as never, audit as never, notifications as never);
  return { service, tx, findUnique, findUniqueOrThrow, update, create, updateMany, proposals, publication, audit, notifications };
}

describe('EvaluationResultsService', () => {
  it('rechaza contrato inválido antes de iniciar la transacción', async () => {
    // ARRANGE
    const { service } = setup();

    // ACT + ASSERT
    await expect(service.apply({ ...input, resultado: 'desconocido' } as never, 'event-1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.apply(input as never, '   ')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un reclamo vencido y no procesa la propuesta', async () => {
    // ARRANGE
    const { service, updateMany, findUniqueOrThrow } = setup();
    updateMany.mockResolvedValue({ count: 0 });

    // ACT + ASSERT
    await expect(service.apply(input as never, 'event-1', { id: 'claim-1', token: 'old-token' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('devuelve no encontrada si la propuesta no existe', async () => {
    // ARRANGE
    const { service } = setup({ initial: false });

    // ACT + ASSERT
    await expect(service.apply(input as never, 'event-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza evaluación de una versión desactualizada', async () => {
    // ARRANGE
    const { service } = setup({ version: 1 });

    // ACT + ASSERT
    await expect(service.apply(input as never, 'event-1')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'VERSION_DESACTUALIZADA' }),
    });
  });

  it('aplica una evaluación favorable, publica y registra auditoría', async () => {
    // ARRANGE
    const { service, update, create, publication, audit, notifications } = setup();

    // ACT
    const result = await service.apply(input as never, 'event-1', undefined, 'gemini-test');

    // ASSERT
    expect(result).toEqual({ id_evaluacion: 'evaluation-1', id_propuesta: proposalId, estado: 'aprobada' });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ modelo_proveedor: 'gemini-test' }) }));
    expect(publication.createPublishedActivityIfApproved).toHaveBeenCalledOnce();
    expect(update).toHaveBeenLastCalledWith({ where: { id_propuesta: proposalId }, data: { estado: 'aprobada' } });
    expect(audit.record).toHaveBeenCalledOnce();
    expect(notifications.enqueue).not.toHaveBeenCalled();
  });

  it('deriva a revisión cuando la respuesta requiere revisión y notifica al proponente', async () => {
    // ARRANGE
    const { service, notifications, publication, audit } = setup();

    // ACT
    const result = await service.apply({ ...input, resultado: 'requiere_revision', razones: 'Revisar ubicación.' } as never, 'event-review');

    // ASSERT
    expect(result.estado).toBe('en_revision');
    expect(publication.createPublishedActivityIfApproved).not.toHaveBeenCalled();
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      tipo_evento: 'propuesta_en_revision', id_destinatario: 'owner-1', mensaje: 'Revisar ubicación.',
    }), expect.anything());
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ estado_nuevo: 'en_revision' }), expect.anything());
  });

  it('conserva la revisión administrativa si falla una precondición HTTP al publicar', async () => {
    // ARRANGE
    const { service, publication, notifications } = setup();
    publication.createPublishedActivityIfApproved.mockRejectedValue(new HttpException('coordenadas inválidas', 422));

    // ACT
    const result = await service.apply(input as never, 'event-publication-blocked');

    // ASSERT
    expect(result.estado).toBe('en_revision');
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      mensaje: 'La propuesta necesita revisión de los controles de publicación.',
    }), expect.anything());
  });

  it('no vuelve a crear una evaluación idéntica para una clave ya procesada', async () => {
    // ARRANGE
    const previous = {
      id_evaluacion: 'evaluation-existing', id_propuesta: proposalId, version_propuesta: 2,
      resultado: 'favorable', respuesta_valida: true, version_politica: 'v1', modelo_proveedor: null,
      razones: null, indicadores_json: indicators,
    };
    const { service, create, publication } = setup({ existingEvaluation: previous });

    // ACT
    const result = await service.apply(input as never, 'event-existing');

    // ASSERT
    expect(result).toEqual({ id_evaluacion: 'evaluation-existing', id_propuesta: proposalId, estado: 'pendiente_evaluacion' });
    expect(create).not.toHaveBeenCalled();
    expect(publication.createPublishedActivityIfApproved).not.toHaveBeenCalled();
  });
});
