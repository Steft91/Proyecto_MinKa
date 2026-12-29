import { describe, expect, it, vi } from 'vitest';
import { NotificationController } from './notification.controller.js';

describe('NotificationController', () => {
  it('consulta notificaciones de la sesión actual', async () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const getMine = vi.fn().mockResolvedValue([{ id: 'notification-1' }]);
    const controller = new NotificationController({ getMine } as never);

    // ACT
    const result = await controller.mine({ sesion: session } as never);

    // ASSERT
    expect(result).toEqual([{ id: 'notification-1' }]);
    expect(getMine).toHaveBeenCalledWith(session);
  });

  it('reenvía el id de notificación y la sesión al marcar lectura', async () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const markRead = vi.fn().mockResolvedValue({ id: 'notification-1', leida: true });
    const controller = new NotificationController({ markRead } as never);

    // ACT
    const result = await controller.markRead({ sesion: session } as never, 'notification-1', {} as never);

    // ASSERT
    expect(result.leida).toBe(true);
    expect(markRead).toHaveBeenCalledWith(session, 'notification-1');
  });
});
