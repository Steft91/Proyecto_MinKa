import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityProjectionSyncService } from './activity-projection-sync.service.js';

afterEach(() => vi.unstubAllEnvs());

const activityId = '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';
const userId = '3a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';
const registrationId = '4a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';

function activity(overrides: Record<string, unknown> = {}) {
  return {
    id_actividad: activityId, estado: 'publicada', version_publicada: 3,
    contenido_aprobado_json: { titulo: 'Jornada Minka', inicio_previsto: '2027-01-10T15:00:00.000Z', cupo_maximo: 12 },
    propuesta: { version_actual: 3, titulo: 'Jornada Minka', inicio_previsto: new Date('2027-01-10T15:00:00.000Z'), cupo_maximo: 12 },
    cancelada_en: null, motivo_cancelacion: null,
    ...overrides,
  };
}

function setup(options: { enabled?: boolean; rows?: Array<{ id_actividad: string }>; activity?: ReturnType<typeof activity>; reply?: unknown } = {}) {
  const queryRaw = vi.fn().mockResolvedValue(options.rows ?? [{ id_actividad: activityId }]);
  const update = vi.fn().mockResolvedValue(options.activity ?? activity());
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const known = vi.fn().mockResolvedValue([{ id_usuario: userId }]);
  const tx = { $queryRaw: queryRaw, actividad: { update, updateMany }, usuario: { findMany: known } };
  const prisma = {
    client: {
      $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx),
      actividad: { updateMany },
    },
  };
  const request = vi.fn().mockResolvedValue(options.reply ?? { version: 3, publicada: true });
  const registration = { enabled: vi.fn(() => options.enabled ?? true), request };
  const enqueue = vi.fn();
  const service = new ActivityProjectionSyncService(prisma as never, registration as never, { enqueue } as never);
  return { service, queryRaw, update, updateMany, known, request, enqueue, registration };
}

describe('ActivityProjectionSyncService', () => {
  it('no reclama trabajo si Inscripciones está deshabilitado', async () => {
    // ARRANGE
    const { service, queryRaw } = setup({ enabled: false });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('devuelve false cuando no hay actividades pendientes de sincronizar', async () => {
    // ARRANGE
    const { service, request, update } = setup({ rows: [] });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('proyecta actividad publicada y confirma el avance de versión', async () => {
    // ARRANGE
    const { service, request, updateMany } = setup();

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(request).toHaveBeenCalledWith(`internal/activities/${activityId}/capacity`, 'PUT', {
      body: {
        titulo: 'Jornada Minka', inicio: '2027-01-10T15:00:00.000Z', cupo_maximo: 12,
        publicada: true, version: 3,
      },
    });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id_actividad: activityId, reclamo_sync_inscripciones: expect.any(String) }),
      data: expect.objectContaining({ version_sync_inscripciones: 3, reclamo_sync_inscripciones: null, vence_sync_inscripciones: null }),
    }));
  });

  it('reintenta si Inscripciones no confirma la misma versión y visibilidad', async () => {
    // ARRANGE
    const { service, updateMany } = setup({ reply: { version: 2, publicada: true } });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reclamo_sync_inscripciones: null, vence_sync_inscripciones: null }),
    }));
  });

  it('al sincronizar cancelación avisa solo a usuarios locales válidos', async () => {
    // ARRANGE
    const cancelledAt = new Date('2026-12-17T12:00:00.000Z');
    const cancelled = activity({ estado: 'cancelada', cancelada_en: cancelledAt, motivo_cancelacion: 'Clima' });
    const reply = { version: 4, publicada: false, canceladas: [
      { id_usuario: userId, id_inscripcion: registrationId },
      { id_usuario: 'no-es-uuid', id_inscripcion: registrationId },
    ] };
    const { service, request, known, enqueue } = setup({ activity: cancelled, reply });

    // ACT
    await service.dispatchOne();

    // ASSERT
    expect(request).toHaveBeenCalledWith(expect.any(String), 'PUT', expect.objectContaining({
      body: expect.objectContaining({ publicada: false, version: 4, cancelacion: { motivo: 'Clima', ocurrida_en: cancelledAt.toISOString() } }),
    }));
    expect(known).toHaveBeenCalledWith({ where: { id_usuario: { in: [userId] } }, select: { id_usuario: true } });
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ id_destinatario: userId, tipo_evento: 'actividad_cancelada' }), expect.anything());
  });

  it('no inicia el ciclo automático durante las pruebas', () => {
    // ARRANGE
    vi.stubEnv('NODE_ENV', 'test');
    const { service } = setup();

    // ACT + ASSERT
    expect(service.onModuleInit()).toBeUndefined();
    expect(service.onModuleDestroy()).toBeUndefined();
  });
});
