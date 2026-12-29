import { describe, expect, it, vi } from 'vitest';
import { EvaluationDispatchService } from './evaluation-dispatch.service.js';
import { GeminiProviderError } from '../ai-evaluation/gemini-evaluation.adapter.js';

const proposalId = '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';
const solicitation = {
  id_solicitud: 'solicitation-1', id_propuesta: proposalId, version_propuesta: 2,
  evento_clave: 'proposal-1:v2', contenido_json: { id_propuesta: proposalId, version_actual: 2, titulo: 'Jornada' },
};

function setup(options: { gemini?: boolean; gateway?: boolean; row?: boolean } = {}) {
  const queryRaw = vi.fn().mockResolvedValue(options.row === false ? [] : [solicitation]);
  const updateSolicitation = vi.fn().mockResolvedValue(solicitation);
  const updateSolicitationMany = vi.fn().mockResolvedValue({ count: 1 });
  const updateProposalMany = vi.fn().mockResolvedValue({ count: 1 });
  const findProposal = vi.fn().mockResolvedValue({ id_proponente: 'owner-1', id_propuesta: proposalId });
  const tx = {
    $queryRaw: queryRaw,
    solicitudEvaluacion: { update: updateSolicitation, updateMany: updateSolicitationMany },
    propuesta: { updateMany: updateProposalMany, findUniqueOrThrow: findProposal },
  };
  const prisma = { client: { $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx), solicitudEvaluacion: { updateMany: updateSolicitationMany } } };
  const gateway = { isConfigured: vi.fn(() => options.gateway ?? false), submit: vi.fn() };
  const gemini = { isConfigured: vi.fn(() => options.gemini ?? false), evaluate: vi.fn() };
  const results = { apply: vi.fn() };
  const audit = { record: vi.fn() };
  const notifications = { enqueue: vi.fn() };
  const service = new EvaluationDispatchService(prisma as never, gateway as never, gemini as never, results as never, audit as never, notifications as never);
  return { service, queryRaw, updateSolicitation, updateSolicitationMany, updateProposalMany, findProposal, gateway, gemini, results, audit, notifications };
}

describe('EvaluationDispatchService', () => {
  it('no reclama una evaluación si no hay proveedor configurado', async () => {
    // ARRANGE
    const { service, queryRaw } = setup();

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('devuelve false si la cola no tiene solicitudes aptas', async () => {
    // ARRANGE
    const { service, queryRaw, gemini } = setup({ gemini: true, row: false });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(queryRaw).toHaveBeenCalledOnce();
    expect(gemini.evaluate).not.toHaveBeenCalled();
  });

  it('evalúa con Gemini y entrega el resultado junto con el reclamo vigente', async () => {
    // ARRANGE
    const evaluation = { id_propuesta: proposalId, version_propuesta: 2, resultado: 'favorable' };
    const { service, gemini, results } = setup({ gemini: true });
    gemini.evaluate.mockResolvedValue({ ...evaluation, providerModel: 'gemini-test' });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(gemini.evaluate).toHaveBeenCalledWith(solicitation.contenido_json);
    expect(results.apply).toHaveBeenCalledWith(evaluation, solicitation.evento_clave, {
      id: solicitation.id_solicitud, token: expect.any(String),
    }, 'gemini-test');
  });

  it('entrega por gateway externo y marca la solicitud como entregada', async () => {
    // ARRANGE
    const { service, gateway, updateSolicitationMany, gemini } = setup({ gateway: true, gemini: true });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(gateway.submit).toHaveBeenCalledWith(solicitation.contenido_json, solicitation.evento_clave);
    expect(gemini.evaluate).not.toHaveBeenCalled();
    expect(updateSolicitationMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id_solicitud: solicitation.id_solicitud, estado: 'enviando', token_reclamo: expect.any(String) }),
      data: expect.objectContaining({ estado: 'entregada', token_reclamo: null, ultimo_error: null }),
    }));
  });

  it('deriva a revisión y notifica si Gemini falla después de reclamar la solicitud', async () => {
    // ARRANGE
    const { service, gemini, updateSolicitationMany, updateProposalMany, audit, notifications } = setup({ gemini: true });
    gemini.evaluate.mockRejectedValue(new GeminiProviderError('GEMINI_HTTP_503'));

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(updateSolicitationMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ estado: 'requiere_revision', ultimo_error: 'GEMINI_HTTP_503', token_reclamo: null }),
    }));
    expect(updateProposalMany).toHaveBeenCalledWith(expect.objectContaining({ data: { estado: 'en_revision' } }));
    expect(audit.record).toHaveBeenCalledOnce();
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      id_destinatario: 'owner-1', tipo_evento: 'propuesta_en_revision',
    }), expect.anything());
  });

  it('no duplica la derivación ni la notificación si el reclamo ya fue reemplazado', async () => {
    // ARRANGE
    const { service, gateway, updateSolicitationMany, updateProposalMany, audit, notifications } = setup({ gateway: true });
    gateway.submit.mockRejectedValue(new Error('sin conexión'));
    updateSolicitationMany.mockResolvedValue({ count: 0 });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(updateProposalMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.enqueue).not.toHaveBeenCalled();
  });
});
