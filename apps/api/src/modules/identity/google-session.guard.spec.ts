import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { GoogleSessionGuard } from './google-session.guard.js';

const session: SesionActual = {
  id_usuario: 'user-1', correo: 'user@example.test', correo_verificado: true, perfil_completo: true,
  mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 5,
};

function setup(authorization?: string) {
  const request: { header: ReturnType<typeof vi.fn>; sesion?: SesionActual } = {
    header: vi.fn().mockReturnValue(authorization),
  };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext;
  const verifier = { verify: vi.fn().mockResolvedValue({ sub: 'google-subject' }) };
  const identity = { getSessionByGoogleSubject: vi.fn().mockResolvedValue(session) };
  return { guard: new GoogleSessionGuard(verifier as never, identity as never), context, request, verifier, identity };
}

describe('GoogleSessionGuard', () => {
  it('rechaza ausencia de encabezado o esquema distinto a Bearer', async () => {
    // ARRANGE
    const noHeader = setup();
    const wrongScheme = setup('Basic credential');

    // ACT + ASSERT
    await expect(noHeader.guard.canActivate(noHeader.context)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(wrongScheme.guard.canActivate(wrongScheme.context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(noHeader.verifier.verify).not.toHaveBeenCalled();
    expect(wrongScheme.identity.getSessionByGoogleSubject).not.toHaveBeenCalled();
  });

  it('verifica el token y agrega la sesión de Identidad a la solicitud', async () => {
    // ARRANGE
    const { guard, context, request, verifier, identity } = setup('bEaReR token-value');

    // ACT
    const allowed = await guard.canActivate(context);

    // ASSERT
    expect(allowed).toBe(true);
    expect(verifier.verify).toHaveBeenCalledWith('token-value');
    expect(identity.getSessionByGoogleSubject).toHaveBeenCalledWith('google-subject');
    expect(request.sesion).toBe(session);
  });

  it('propaga fallos de verificación e identidad', async () => {
    // ARRANGE
    const invalidToken = setup('Bearer expired');
    invalidToken.verifier.verify.mockRejectedValue(new UnauthorizedException());
    const identityUnavailable = setup('Bearer valid');
    identityUnavailable.identity.getSessionByGoogleSubject.mockRejectedValue(new Error('identity down'));

    // ACT + ASSERT
    await expect(invalidToken.guard.canActivate(invalidToken.context)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(identityUnavailable.guard.canActivate(identityUnavailable.context)).rejects.toThrow('identity down');
  });
});
