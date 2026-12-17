import { ForbiddenException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ActivityLifecycleService } from './activity-lifecycle.service.js';

const organizerId = 'organizer-1';
const session: SesionActual = {
  id_usuario: organizerId, correo: 'organizer@example.test', correo_verificado: true,
  perfil_completo: true, mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 5,
};
const content = {
  categoria_codigo: 'limpieza', titulo: 'Limpieza comunitaria', descripcion: 'Limpiar el parque.',
  finalidad_comunitaria: 'Cuidar el barrio.', direccion_lugar: 'La Mena 2', latitud_lugar: -0.25,
  longitud_lugar: -78.56, inicio_previsto: '2027-01-10T15:00:00.000Z', fin_previsto: '2027-01-10T17:00:00.000Z', cupo_maximo: 8,
};

function activity(overrides: Record<string, unknown> = {}) {
  return {
    id_actividad: 'activity-1', id_propuesta: 'proposal-1', id_organizador_actual: organizerId,
    estado: 'publicada', motivo_cancelacion: null, contenido_aprobado_json: content,
    version_publicada: 1,
    propuesta: { id_propuesta: 'proposal-1', version_actual: 1, titulo: content.titulo, categoria: { codigo: 'limpieza' } },
    ...overrides,
  };
}

function setup(options: { session?: SesionActual; current?: ReturnType<typeof activity> } = {}) {
  const current = options.current ?? activity();
  const update = vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...current, ...data }));
  const findMany = vi.fn().mockResolvedValue([
    { id_usuario: 'participant-1', id_inscripcion: 'registration-1' },
    { id_usuario: organizerId, id_inscripcion: 'registration-2' },
  ]);
  const updateMany = vi.fn();
  const findUnique = vi.fn().mockResolvedValue(current);
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    actividad: { findUnique, update },
    inscripcion: { findMany, updateMany },
  };
  const prisma = { client: { ...tx, $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx) } };
  const methods = { assertActive: vi.fn(), getPermissions: vi.fn(() => ({ puede_administrar: false })), canPropose: vi.fn(() => true) };
  const access = methods;
  const proposals = {
    getCurrentSession: vi.fn().mockResolvedValue(options.session ?? session),
    toEvaluable: vi.fn(() => content),
    createLinked: vi.fn().mockResolvedValue({ id_propuesta: 'reschedule-proposal-1' }),
  };
  const audit = { record: vi.fn() };
  const notifications = { enqueue: vi.fn() };
  const service = new ActivityLifecycleService(prisma as never, access as never, proposals as never, audit as never, notifications as never);
  return { service, tx, methods, proposals, audit, notifications, update, updateMany, findMany };
}

describe('ActivityLifecycleService', () => {
  it('devuelve el panel de gestión al organizador y habilita reprogramación', async () => {
    // ARRANGE
    const { service, methods } = setup();

    // ACT
    const result = await service.management(session, 'activity-1');

    // ASSERT
    expect(result).toMatchObject({
      id_actividad: 'activity-1', titulo: content.titulo, estado: 'publicada',
      puede_reprogramar: true, puede_gestionar_asistencia: true,
      inicio_previsto: content.inicio_previsto, fin_previsto: content.fin_previsto,
    });
    expect(methods.assertActive).toHaveBeenCalledWith(session);
  });

  it('bloquea que una persona ajena gestione la actividad', async () => {
    // ARRANGE
    const outsider: SesionActual = { ...session, id_usuario: 'outsider' };
    const { service } = setup({ session: outsider });

    // ACT + ASSERT
    await expect(service.management(outsider, 'activity-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('recupera el contenido publicado desde la propuesta cuando el snapshot no es un objeto', async () => {
    // ARRANGE
    const { service } = setup({ current: activity({ contenido_aprobado_json: null }) });

    // ACT
    const result = await service.management(session, 'activity-1');

    // ASSERT
    expect(result).toMatchObject({ titulo: content.titulo, inicio_previsto: content.inicio_previsto, fin_previsto: content.fin_previsto });
  });

  it('cancela la actividad, libera inscripciones sin penalización y avisa a inscritos', async () => {
    // ARRANGE
    const { service, update, updateMany, findMany, audit, notifications } = setup();

    // ACT
    const result = await service.cancel(session, 'activity-1', 'Lluvia intensa');

    // ASSERT
    expect(result).toMatchObject({ estado: 'cancelada', motivo_cancelacion: 'Lluvia intensa' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id_actividad: 'activity-1', estado: { in: ['activa', 'pendiente_suspension'] } } }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'cancelada', motivo_cancelacion: 'Lluvia intensa' }) }));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'cancelada_actividad', penalizacion_cancelacion_aplicada: false }) }));
    expect(audit.record).toHaveBeenCalledOnce();
    expect(notifications.enqueue).toHaveBeenCalledTimes(2);
  });

  it('reintenta una cancelación idempotente sin repetir escrituras ni notificaciones', async () => {
    // ARRANGE
    const cancelled = activity({ estado: 'cancelada', motivo_cancelacion: 'Cerrado por clima' });
    const { service, update, updateMany, audit, notifications } = setup({ current: cancelled });

    // ACT
    const result = await service.cancel(session, 'activity-1', 'Cerrado por clima');

    // ASSERT
    expect(result.estado).toBe('cancelada');
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.enqueue).not.toHaveBeenCalled();
  });

  it('avisa al organizador aunque no tenga una inscripción activa propia', async () => {
    // ARRANGE
    const { service, findMany, notifications } = setup();
    findMany.mockResolvedValue([]);

    // ACT
    await service.cancel(session, 'activity-1', 'Cierre del espacio comunitario');

    // ASSERT
    expect(notifications.enqueue).toHaveBeenCalledOnce();
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      id_destinatario: organizerId, tipo_evento: 'actividad_cancelada', mensaje: 'Cierre del espacio comunitario',
    }), expect.any(Object));
  });

  it('crea propuesta vinculada, registra auditoría y avisa cuando se pide reprogramar', async () => {
    // ARRANGE
    const { service, proposals, audit, notifications } = setup();
    const input = {
      inicio_previsto: '2027-01-11T15:00:00.000Z', fin_previsto: '2027-01-11T17:00:00.000Z', motivo: 'Cambio del espacio disponible.',
    };

    // ACT
    const result = await service.reschedule(session, 'activity-1', input, '00000000-0000-4000-8000-000000000001');

    // ASSERT
    expect(result).toEqual({ id_propuesta: 'reschedule-proposal-1' });
    expect(proposals.createLinked).toHaveBeenCalledWith(expect.any(Object), session, expect.objectContaining({
      inicio_previsto: input.inicio_previsto, fin_previsto: input.fin_previsto,
    }), { proposalId: 'proposal-1', reason: input.motivo }, '00000000-0000-4000-8000-000000000001');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ accion: 'reprogramacion_solicitada' }), expect.any(Object));
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({ tipo_evento: 'actividad_reprogramacion_solicitada' }), expect.any(Object));
  });

  it('rechaza claves inválidas y horarios idénticos al publicado', async () => {
    // ARRANGE
    const { service, proposals } = setup();
    const sameSchedule = {
      inicio_previsto: content.inicio_previsto, fin_previsto: content.fin_previsto, motivo: 'Sin cambio.',
    };

    // ACT + ASSERT
    await expect(service.reschedule(session, 'activity-1', sameSchedule, 'not-a-uuid')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'CLAVE_INVALIDA' }),
    });
    await expect(service.reschedule(session, 'activity-1', sameSchedule, '00000000-0000-4000-8000-000000000002')).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'HORARIO_SIN_CAMBIOS' }),
    });
    expect(proposals.createLinked).not.toHaveBeenCalled();
  });

  it('rechaza reprogramación por administración si no es organizadora y cuando la actividad no está publicada', async () => {
    // ARRANGE
    const administrator: SesionActual = { ...session, id_usuario: 'admin-1', roles: ['administrador'] };
    const notOwner = setup({ session: administrator });
    notOwner.methods.getPermissions.mockReturnValue({ puede_administrar: true });
    const unpublished = setup({ current: activity({ estado: 'finalizada' }) });
    const input = { inicio_previsto: '2027-01-11T15:00:00.000Z', fin_previsto: '2027-01-11T17:00:00.000Z', motivo: 'Cambio del espacio.' };
    const key = '00000000-0000-4000-8000-000000000004';

    // ACT + ASSERT
    await expect(notOwner.service.reschedule(administrator, 'activity-1', input, key)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ORGANIZADOR_REQUERIDO' }),
    });
    await expect(unpublished.service.reschedule(session, 'activity-1', input, key)).rejects.toMatchObject({
      response: expect.objectContaining({ codigo: 'ACTIVIDAD_NO_PUBLICADA' }),
    });
  });
});
