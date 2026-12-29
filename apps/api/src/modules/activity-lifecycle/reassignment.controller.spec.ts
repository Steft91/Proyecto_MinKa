import { describe, expect, it, vi } from 'vitest';
import { ReassignmentController } from './reassignment.controller.js';

describe('ReassignmentController', () => {
  it('delega panel, propuesta, listado, respuesta y ejecución', async () => {
    // ARRANGE
    const session = { id_usuario: 'admin-1' };
    const service = {
      panel: vi.fn(), propose: vi.fn(), mine: vi.fn(), respond: vi.fn(), execute: vi.fn(),
    };
    const controller = new ReassignmentController(service as never);
    const request = { sesion: session } as never;
    const body = { id_candidato: 'candidate-1', motivo: 'Necesita reasignación' };

    // ACT
    await controller.panel(request, 'activity-1');
    await controller.propose(request, 'activity-1', body as never);
    await controller.mine(request);
    await controller.respond(request, 'request-1', { decision: 'aceptar' } as never);
    await controller.execute(request, 'request-1');

    // ASSERT
    expect(service.panel).toHaveBeenCalledWith(session, 'activity-1');
    expect(service.propose).toHaveBeenCalledWith(session, 'activity-1', 'candidate-1', 'Necesita reasignación');
    expect(service.mine).toHaveBeenCalledWith(session);
    expect(service.respond).toHaveBeenCalledWith(session, 'request-1', true);
    expect(service.execute).toHaveBeenCalledWith(session, 'request-1');
  });

  it('mapea decisión de rechazo a false', async () => {
    // ARRANGE
    const service = { respond: vi.fn() };
    const controller = new ReassignmentController(service as never);

    // ACT
    await controller.respond({ sesion: { id_usuario: 'candidate-1' } } as never, 'request-1', { decision: 'rechazar' } as never);

    // ASSERT
    expect(service.respond).toHaveBeenCalledWith({ id_usuario: 'candidate-1' }, 'request-1', false);
  });
});
