import { describe, expect, it, vi } from 'vitest';
import { ProposalsController } from './proposals.controller.js';

describe('ProposalsController', () => {
  it('delega elegibilidad, listado, detalle e historial con la sesión y el id', async () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const service = {
      eligibility: vi.fn().mockResolvedValue({ puede_proponer: true }),
      getMine: vi.fn().mockResolvedValue([]),
      getByIdAuthorized: vi.fn().mockResolvedValue({ id_propuesta: 'proposal-1' }),
      getHistory: vi.fn().mockResolvedValue([]),
    };
    const controller = new ProposalsController(service as never);
    const req = { sesion: session } as never;

    // ACT + ASSERT
    await expect(controller.eligibility(req)).resolves.toEqual({ puede_proponer: true });
    await expect(controller.mine(req)).resolves.toEqual([]);
    await expect(controller.detail(req, 'proposal-1')).resolves.toEqual({ id_propuesta: 'proposal-1' });
    await expect(controller.history(req, 'proposal-1')).resolves.toEqual([]);
    expect(service.getByIdAuthorized).toHaveBeenCalledWith(session, 'proposal-1');
    expect(service.getHistory).toHaveBeenCalledWith(session, 'proposal-1');
  });

  it('reenvía body y clave idempotente al crear o editar una propuesta', async () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const createBody = { titulo: 'Jornada' };
    const updateBody = { cambios: { titulo: 'Jornada 2' }, version_propuesta: 1 };
    const service = { create: vi.fn().mockResolvedValue({}), updateOwned: vi.fn().mockResolvedValue({}) };
    const controller = new ProposalsController(service as never);
    const req = { sesion: session } as never;

    // ACT
    await controller.create(req, createBody as never, 'key-1');
    await controller.update(req, 'proposal-1', updateBody as never);

    // ASSERT
    expect(service.create).toHaveBeenCalledWith(session, createBody, 'key-1');
    expect(service.updateOwned).toHaveBeenCalledWith(session, 'proposal-1', updateBody);
  });
});
