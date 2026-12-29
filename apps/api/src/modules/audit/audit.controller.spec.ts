import { describe, expect, it, vi } from 'vitest';
import { AuditController } from './audit.controller.js';

describe('AuditController', () => {
  it('consulta auditoría de la entidad solicitada para la sesión actual', async () => {
    // ARRANGE
    const session = { id_usuario: 'admin-1' };
    const findByEntity = vi.fn().mockResolvedValue([{ accion: 'propuesta_aprobada' }]);
    const controller = new AuditController({ findByEntity } as never);

    // ACT
    const result = await controller.list({ sesion: session } as never, { entity: 'propuesta', id: 'proposal-1' } as never);

    // ASSERT
    expect(result).toEqual([{ accion: 'propuesta_aprobada' }]);
    expect(findByEntity).toHaveBeenCalledWith(session, 'propuesta', 'proposal-1');
  });
});
