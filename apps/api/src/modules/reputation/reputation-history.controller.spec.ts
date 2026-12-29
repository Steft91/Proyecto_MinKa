import { describe, expect, it, vi } from 'vitest';
import { ReputationHistoryService } from './reputation-history.controller.js';

const activityId = '20fa05d3-96dd-4479-9209-9d3e0ee120fd';
const registrationId = '4b0ef347-97c9-49b1-99ba-e2bf11e9dc86';

function movement(type: string, eventId: string, overrides: Record<string, unknown> = {}) {
  return {
    id_movimiento: `movement-${type}`, evento_id: eventId, tipo: type,
    creado_en: '2026-12-17T12:00:00.000Z', puntos_delta: 10, estrellas_delta: '0.5',
    puntos_despues: 10, estrellas_despues: '5', motivo: null,
    ...overrides,
  };
}

function setup(movements: unknown[] = []) {
  const history = vi.fn().mockResolvedValue(movements);
  const findActivities = vi.fn().mockResolvedValue([{ id_actividad: activityId, propuesta: { titulo: 'Jornada de limpieza' } }]);
  const findRegistrations = vi.fn().mockResolvedValue([{ id_inscripcion: registrationId, id_actividad: activityId, actividad: { propuesta: { titulo: 'Reforestación barrial' } } }]);
  const service = new ReputationHistoryService({ history } as never, { client: { actividad: { findMany: findActivities }, inscripcion: { findMany: findRegistrations } } } as never);
  return { service, history, findActivities, findRegistrations };
}

describe('ReputationHistoryService', () => {
  it('asocia movimientos de asistencia con el nombre de la actividad y explica el tipo', async () => {
    // ARRANGE
    const { service, findActivities, findRegistrations } = setup([
      movement('participacion', `attendance:${activityId}:participant:participation`),
      movement('inasistencia', `attendance:${activityId}:participant:absence`, { motivo: '  Revisión administrativa  ' }),
    ]);
    findRegistrations.mockResolvedValue([]);

    // ACT
    const result = await service.mine('user-1');

    // ASSERT
    expect(findActivities).toHaveBeenCalledWith(expect.objectContaining({ where: { id_actividad: { in: [activityId] } } }));
    expect(findRegistrations).toHaveBeenCalledWith(expect.objectContaining({ where: { id_inscripcion: { in: [] }, id_usuario: 'user-1' } }));
    expect(result).toMatchObject([
      { actividad: 'Jornada de limpieza', explicacion: 'Completaste la actividad.', estrellas_delta: 0.5 },
      { actividad: 'Jornada de limpieza', explicacion: 'Revisión administrativa', puntos_despues: 10 },
    ]);
  });

  it('resuelve cancelación tardía desde la inscripción y usa textos predeterminados si no hay motivo', async () => {
    // ARRANGE
    const { service, findRegistrations } = setup([
      movement('cancelacion_tardia', `registration:${registrationId}:late-cancellation`),
      movement('correccion', 'manual-adjustment:1', { motivo: '  ' }),
    ]);

    // ACT
    const result = await service.mine('user-2');

    // ASSERT
    expect(findRegistrations).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_inscripcion: { in: [registrationId] }, id_usuario: 'user-2' },
    }));
    expect(result).toMatchObject([
      { actividad: 'Inscripción a una actividad', explicacion: 'Cancelaste la inscripción con menos de 24 horas de anticipación.' },
      { actividad: 'Ajuste administrativo', explicacion: 'Se realizó un ajuste administrativo a tu reputación.' },
    ]);
  });

  it('usa etiquetas generales para movimientos cuyo evento no identifica una actividad', async () => {
    // ARRANGE
    const { service } = setup([movement('nuevo_tipo', 'event-without-activity')]);

    // ACT
    const result = await service.mine('user-3');

    // ASSERT
    expect(result[0]).toMatchObject({ actividad: 'Movimiento de reputación', explicacion: 'Se actualizó tu reputación.' });
  });
});
