import { describe, expect, it, vi } from 'vitest';
import { ProfileController } from './profile.controller.js';

describe('ProfileController', () => {
  it('devuelve perfil de sesión y envía cambios al servicio con UUID actual', async () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const profile = { nombres: 'Ana' };
    const completeProfile = vi.fn().mockResolvedValue({ id_usuario: 'user-1', perfil_completo: true });
    const controller = new ProfileController({ completeProfile } as never);

    // ACT + ASSERT
    expect(controller.me({ sesion: session } as never)).toBe(session);
    await expect(controller.complete({ sesion: session } as never, profile as never)).resolves.toEqual({ id_usuario: 'user-1', perfil_completo: true });
    expect(completeProfile).toHaveBeenCalledWith('user-1', profile);
  });
});
