import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdentityController } from './identity.controller.js';

afterEach(() => vi.unstubAllEnvs());

describe('IdentityController', () => {
  it('expone client id normalizado o null', () => {
    // ARRANGE
    const controller = new IdentityController({} as never, {} as never);
    vi.stubEnv('GOOGLE_CLIENT_ID', ' client-id ');

    // ACT + ASSERT
    expect(controller.googleConfig()).toEqual({ clientId: 'client-id' });
    vi.stubEnv('GOOGLE_CLIENT_ID', ' ');
    expect(controller.googleConfig()).toEqual({ clientId: null });
  });

  it('verifica token y entrega claims al servicio de identidad', async () => {
    // ARRANGE
    const claims = { sub: 'subject' };
    const verify = vi.fn().mockResolvedValue(claims);
    const loginWithGoogle = vi.fn().mockResolvedValue({ id_usuario: 'user-1' });
    const controller = new IdentityController({ verify } as never, { loginWithGoogle } as never);

    // ACT
    const result = await controller.google({ idToken: 'token' } as never);

    // ASSERT
    expect(verify).toHaveBeenCalledWith('token');
    expect(loginWithGoogle).toHaveBeenCalledWith(claims);
    expect(result).toEqual({ id_usuario: 'user-1' });
  });

  it('devuelve la sesión que colocó el guard en la petición', () => {
    // ARRANGE
    const session = { id_usuario: 'user-1' };
    const controller = new IdentityController({} as never, {} as never);

    // ACT + ASSERT
    expect(controller.me({ sesion: session } as never)).toBe(session);
  });
});
