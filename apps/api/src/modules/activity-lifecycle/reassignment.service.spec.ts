import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ReassignmentService } from './reassignment.service.js';

const activityId = '20fa05d3-96dd-4479-9209-9d3e0ee120fd';
const requestId = 'd1e69ab0-d404-40fc-a9a4-11a90775e0d1';
const oldOwnerId = 'e4833191-b26a-41d2-8253-f58f63935170';
const candidateId = 'b24aa50e-324a-4a58-b2a5-8a6ca6d91ae2';
const admin: SesionActual = {
  id_usuario: 'd51280ed-9978-49c1-b57f-58487e78cd60', correo: 'admin@example.test',
  correo_verificado: true, perfil_completo: true, mayor_edad: true, estado: 'activo',
  roles: ['administrador'], puntos: 0, estrellas: 5,
};
const candidate: SesionActual = {
  ...admin, id_usuario: candidateId, correo: 'candidate@example.test', roles: ['ciudadano'], estrellas: 4,
};

function setup(options: { requestState?: string; requestExists?: boolean; activity?: Record<string, unknown>; candidateRows?: unknown[] } = {}) {
  const activity = {
    id_actividad: activityId, id_organizador_actual: oldOwnerId, estado: 'publicada',
    organizador_actual: { estado: 'suspendido' },
    propuesta: { titulo: 'Actividad comunitaria' },
    ...options.activity,
  };
  const request = {
    id_reasignacion: requestId, id_actividad: activityId, id_candidato: candidateId,
    id_organizador_previo: oldOwnerId, id_solicitante: admin.id_usuario, motivo: 'Organizador suspendido',
    estado: options.requestState ?? 'pendiente',
    actividad: { id_organizador_actual: oldOwnerId, estado: 'publicada', propuesta: { titulo: 'Actividad comunitaria' } },
  };
  const activityFindUnique = vi.fn().mockResolvedValue(activity);
  const activityUpdate = vi.fn().mockResolvedValue(undefined);
  const requestFindUnique = vi.fn().mockResolvedValue({ id_actividad: activityId });
  const requestFindUniqueOrThrow = vi.fn().mockResolvedValue(request);
  const requestFindFirst = vi.fn().mockResolvedValue(options.requestExists ? request : null);
  const requestFindMany = vi.fn().mockResolvedValue([request]);
  const requestCreate = vi.fn().mockResolvedValue(request);
  const requestUpdate = vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ ...request, ...data }));
  const userFindUnique = vi.fn().mockResolvedValue({ estado: 'suspendido' });
  const userFindMany = vi.fn().mockResolvedValue(options.candidateRows ?? [{ id_usuario: candidateId, persona: { nombres: 'Ana', apellidos: 'Pérez' } }]);
  const userCount = vi.fn().mockResolvedValue(1);
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    actividad: { findUnique: activityFindUnique, update: activityUpdate },
    reasignacionActividad: {
      findUnique: requestFindUnique, findUniqueOrThrow: requestFindUniqueOrThrow, findFirst: requestFindFirst,
      findMany: requestFindMany, create: requestCreate, update: requestUpdate,
    },
    usuario: { findUnique: userFindUnique, findMany: userFindMany, count: userCount },
  };
  const prisma = {
    client: {
      $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx),
      actividad: { findUnique: activityFindUnique },
      reasignacionActividad: { findFirst: requestFindFirst, findMany: requestFindMany },
      usuario: { findMany: userFindMany },
    },
  };
  const access = { assertAdmin: vi.fn(), assertActive: vi.fn(), assertCanPropose: vi.fn() };
  const proposals = {
    getCurrentSession: vi.fn().mockImplementation((session?: SesionActual) => Promise.resolve(session ?? admin)),
    getAccountSession: vi.fn().mockResolvedValue(candidate),
  };
  const audit = { record: vi.fn() };
  const notifications = { enqueue: vi.fn() };
  const identity = { enabled: vi.fn(() => false), accountState: vi.fn() };
  const service = new ReassignmentService(prisma as never, access as never, proposals as never, audit as never, notifications as never, identity as never);
  return {
    service, tx, activity, request, activityFindUnique, activityUpdate, requestFindFirst, requestFindUnique,
    requestFindUniqueOrThrow, requestCreate, requestUpdate, userFindMany, userFindUnique, userCount, access, proposals,
    audit, notifications, identity,
  };
}

describe('ReassignmentService', () => {
  it('muestra candidatos elegibles cuando administración detecta organizador suspendido', async () => {
    // ARRANGE
    const { service, userFindMany, access } = setup();

    // ACT
    const result = await service.panel(admin, activityId);

    // ASSERT
    expect(access.assertAdmin).toHaveBeenCalledWith(admin);
    expect(result).toMatchObject({ solicitud: null, admite_solicitud: true, candidatos: [{ id_usuario: candidateId, nombre: 'Ana Pérez' }] });
    expect(userFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id_usuario: { not: oldOwnerId }, estado: 'activo', estrellas: { gt: 2.5 } }), take: 100,
    }));
  });

  it('informa si la actividad solicitada no existe', async () => {
    // ARRANGE
    const { service, activityFindUnique } = setup();
    activityFindUnique.mockResolvedValue(null);

    // ACT + ASSERT
    await expect(service.panel(admin, activityId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('oculta candidatos cuando hay una solicitud aceptada en curso', async () => {
    // ARRANGE
    const { service, userFindMany } = setup({ requestState: 'aceptada', requestExists: true });

    // ACT
    const result = await service.panel(admin, activityId);

    // ASSERT
    expect(result).toMatchObject({ admite_solicitud: false, candidatos: [], motivo_no_disponible: 'Ya hay una solicitud de reasignación en curso.' });
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('crea solicitud, guarda auditoría y notifica al candidato', async () => {
    // ARRANGE
    const { service, requestCreate, audit, notifications } = setup();

    // ACT
    const result = await service.propose(admin, activityId, candidateId, 'Organizador suspendido');

    // ASSERT
    expect(result).toMatchObject({ id_reasignacion: requestId, estado: 'pendiente', titulo: 'Actividad comunitaria' });
    expect(requestCreate).toHaveBeenCalledWith({
      data: { id_actividad: activityId, id_organizador_previo: oldOwnerId, id_candidato: candidateId, id_solicitante: admin.id_usuario, motivo: 'Organizador suspendido' },
      include: expect.any(Object),
    });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ accion: 'reasignacion_pendiente' }), expect.any(Object));
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id_destinatario: candidateId, tipo_evento: 'reasignacion_pendiente' }), expect.any(Object));
  });

  it('reutiliza solicitud pendiente idéntica y rechaza candidato distinto', async () => {
    // ARRANGE
    const existing = setup({ requestExists: true });
    const conflicting = setup({ requestExists: true });
    conflicting.requestFindFirst.mockResolvedValue({ ...conflicting.request, id_candidato: 'other-candidate' });

    // ACT + ASSERT
    await expect(existing.service.propose(admin, activityId, candidateId, 'Organizador suspendido'))
      .resolves.toMatchObject({ id_reasignacion: requestId });
    expect(existing.requestCreate).not.toHaveBeenCalled();
    await expect(conflicting.service.propose(admin, activityId, candidateId, 'Otro motivo')).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza proponer al organizador actual y a una persona inexistente', async () => {
    // ARRANGE
    const sameOwner = setup();
    const missingCandidate = setup();
    missingCandidate.userCount.mockResolvedValue(0);

    // ACT + ASSERT
    await expect(sameOwner.service.propose(admin, activityId, oldOwnerId, 'Reasignación necesaria')).rejects.toBeInstanceOf(ConflictException);
    await expect(missingCandidate.service.propose(admin, activityId, candidateId, 'Reasignación necesaria')).rejects.toBeInstanceOf(NotFoundException);
    expect(sameOwner.userCount).not.toHaveBeenCalled();
  });

  it('permite aceptar la reasignación y registra el cambio y aviso al solicitante', async () => {
    // ARRANGE
    const { service, requestUpdate, audit, notifications } = setup();

    // ACT
    const result = await service.respond(candidate, requestId, true);

    // ASSERT
    expect(result.estado).toBe('aceptada');
    expect(requestUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'aceptada', respondida_en: expect.any(Date) }) }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ accion: 'reasignacion_aceptada', estado_anterior: 'pendiente' }), expect.any(Object));
    expect(notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id_destinatario: admin.id_usuario, tipo_evento: 'reasignacion_aceptada' }), expect.any(Object));
  });

  it('bloquea respuestas de otra cuenta y respuestas posteriores a la primera', async () => {
    // ARRANGE
    const wrongPerson = setup();
    const alreadyAnswered = setup({ requestState: 'rechazada' });

    // ACT + ASSERT
    await expect(wrongPerson.service.respond({ ...candidate, id_usuario: 'other-user' }, requestId, true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(alreadyAnswered.service.respond(candidate, requestId, true)).rejects.toBeInstanceOf(ConflictException);
  });

  it('reintenta una aceptación idempotente y permite rechazar una solicitud pendiente', async () => {
    // ARRANGE
    const accepted = setup({ requestState: 'aceptada' });
    const rejected = setup();

    // ACT
    const repeated = await accepted.service.respond(candidate, requestId, true);
    const result = await rejected.service.respond(candidate, requestId, false);

    // ASSERT
    expect(repeated.estado).toBe('aceptada');
    expect(accepted.requestUpdate).not.toHaveBeenCalled();
    expect(accepted.audit.record).not.toHaveBeenCalled();
    expect(result.estado).toBe('rechazada');
    expect(rejected.requestUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'rechazada' }) }));
    expect(rejected.notifications.enqueue).toHaveBeenCalledWith(expect.objectContaining({ mensaje: 'El candidato rechazó la solicitud.' }), expect.any(Object));
  });

  it('aplica una aceptación, cambia organizador y notifica a ambas personas', async () => {
    // ARRANGE
    const { service, activityUpdate, requestUpdate, notifications } = setup({ requestState: 'aceptada' });

    // ACT
    const result = await service.execute(admin, requestId);

    // ASSERT
    expect(result.estado).toBe('aplicada');
    expect(activityUpdate).toHaveBeenCalledWith({ where: { id_actividad: activityId }, data: { id_organizador_actual: candidateId } });
    expect(requestUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'aplicada', aplicada_en: expect.any(Date) }) }));
    expect(notifications.enqueue).toHaveBeenCalledTimes(2);
  });

  it('rechaza ejecutar antes de que el candidato acepte', async () => {
    // ARRANGE
    const { service, activityUpdate } = setup({ requestState: 'pendiente' });

    // ACT + ASSERT
    await expect(service.execute(admin, requestId)).rejects.toBeInstanceOf(ConflictException);
    expect(activityUpdate).not.toHaveBeenCalled();
  });

  it('reintenta la ejecución ya aplicada sin repetir escrituras ni avisos', async () => {
    // ARRANGE
    const { service, activityUpdate, requestUpdate, notifications, audit } = setup({ requestState: 'aplicada' });

    // ACT
    const result = await service.execute(admin, requestId);

    // ASSERT
    expect(result.estado).toBe('aplicada');
    expect(activityUpdate).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();
    expect(notifications.enqueue).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
