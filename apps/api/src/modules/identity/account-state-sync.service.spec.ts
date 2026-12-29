import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountStateSyncService } from './account-state-sync.service.js';

afterEach(() => vi.unstubAllEnvs());

function setup(users: Array<Record<string, unknown>>, snapshots: Array<unknown>) {
  const findMany = vi.fn().mockResolvedValue(users);
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = { client: { usuario: { findMany, updateMany } } };
  const accountSnapshot = vi.fn();
  snapshots.forEach((snapshot) => {
    if (snapshot instanceof Error) accountSnapshot.mockRejectedValueOnce(snapshot);
    else accountSnapshot.mockResolvedValueOnce(snapshot);
  });
  const identity = { enabled: vi.fn(() => true), accountSnapshot };
  return { service: new AccountStateSyncService(prisma as never, identity as never), findMany, updateMany, accountSnapshot };
}

const user = (id: string, overrides: Record<string, unknown> = {}) => ({
  id_usuario: id, estado: 'activo', actualizado_en: new Date('2026-12-01T00:00:00.000Z'), version_reputacion: 1,
  ...overrides,
});

describe('AccountStateSyncService', () => {
  it('sincroniza estado y reputación solo si la versión oficial es más reciente', async () => {
    // ARRANGE
    const { service, updateMany, accountSnapshot } = setup(
      [user('u1'), user('u2', { estado: 'suspendido', version_reputacion: 4 })],
      [
        { estado: 'suspendido', reputacion: { puntos: 20, estrellas: 4.5, version: 2 } },
        { estado: 'suspendido', reputacion: { puntos: 99, estrellas: 5, version: 3 } },
      ],
    );

    // ACT
    await service.syncBatch();

    // ASSERT
    expect(updateMany).toHaveBeenCalledOnce();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id_usuario: 'u1', actualizado_en: user('u1').actualizado_en },
      data: { estado: 'suspendido', puntos: 20, estrellas: 4.5, version_reputacion: 2 },
    });
    expect(accountSnapshot).toHaveBeenCalledTimes(2);
  });

  it('no actualiza cuentas sin cambios ni usuarios que Identidad ya no encuentra', async () => {
    // ARRANGE
    const { service, updateMany } = setup(
      [user('u1'), user('u2')],
      [{ estado: 'activo', reputacion: { puntos: 10, estrellas: 5, version: 1 } }, undefined],
    );

    // ACT
    await service.syncBatch();

    // ASSERT
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('falla el lote si alguna consulta a Identidad falla y lo deja listo para reintento', async () => {
    // ARRANGE
    const { service, findMany } = setup([user('u1')], [new Error('identity unavailable')]);

    // ACT + ASSERT
    await expect(service.syncBatch()).rejects.toThrow('Reconciliación pendiente');
    await service.syncBatch().catch(() => undefined);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('pide la siguiente página usando el cursor cuando el lote está lleno', async () => {
    // ARRANGE
    const users = Array.from({ length: 10 }, (_, index) => user(`user-${String(index).padStart(2, '0')}`));
    const snapshots = users.map(() => ({ estado: 'activo' }));
    const { service, findMany } = setup(users, snapshots);

    // ACT
    await service.syncBatch();
    await service.syncBatch();

    // ASSERT
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ where: {}, take: 10 });
    expect(findMany.mock.calls[1]?.[0]).toMatchObject({ where: { id_usuario: { gt: 'user-09' } }, take: 10 });
  });

  it('no inicia el temporizador en entorno de pruebas y permite destruir el servicio', async () => {
    // ARRANGE
    vi.stubEnv('NODE_ENV', 'test');
    const { service } = setup([], []);

    // ACT + ASSERT
    expect(service.onModuleInit()).toBeUndefined();
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
