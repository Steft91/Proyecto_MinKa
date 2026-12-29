import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ActiveAccountGuard, ActivityOwnerGuard, AdminGuard, ProposalOwnerGuard, ProposerGuard } from './access-control.guards.js';

const id = '20fa05d3-96dd-4479-9209-9d3e0ee120fd';
const session: SesionActual = {
  id_usuario: 'user-1', correo: 'user@example.test', correo_verificado: true, perfil_completo: true,
  mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 5,
};

function context(sesion: SesionActual = session) {
  const request = { sesion, params: { id } };
  return { request, execution: { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext };
}

describe('guards de control de acceso', () => {
  it('delega validación de cuenta activa', () => {
    // ARRANGE
    const access = { assertActive: vi.fn() };
    const { execution } = context();

    // ACT + ASSERT
    expect(new ActiveAccountGuard(access as never).canActivate(execution)).toBe(true);
    expect(access.assertActive).toHaveBeenCalledWith(session);
  });

  it('permite proponer a ciudadanos habilitados y bloquea el rol administrador', () => {
    // ARRANGE
    const access = { assertCanPropose: vi.fn() };
    const citizen = context();
    const adminSession = { ...session, roles: ['administrador'] } as SesionActual;
    const admin = context(adminSession);
    const guard = new ProposerGuard(access as never);

    // ACT + ASSERT
    expect(guard.canActivate(citizen.execution)).toBe(true);
    expect(() => guard.canActivate(admin.execution)).toThrow(ForbiddenException);
    expect(access.assertCanPropose).toHaveBeenCalledWith(adminSession);
  });

  it('delega autorización administrativa', () => {
    // ARRANGE
    const access = { assertAdmin: vi.fn() };
    const { execution } = context();

    // ACT + ASSERT
    expect(new AdminGuard(access as never).canActivate(execution)).toBe(true);
    expect(access.assertAdmin).toHaveBeenCalledWith(session);
  });

  it('valida UUID y propiedad de la propuesta o actividad antes de continuar', async () => {
    // ARRANGE
    const access = { assertActive: vi.fn() };
    const ownership = { assertProposalOwner: vi.fn(), assertActivityOwner: vi.fn() };
    const { execution } = context();

    // ACT + ASSERT
    await expect(new ProposalOwnerGuard(access as never, ownership as never).canActivate(execution)).resolves.toBe(true);
    await expect(new ActivityOwnerGuard(access as never, ownership as never).canActivate(execution)).resolves.toBe(true);
    expect(ownership.assertProposalOwner).toHaveBeenCalledWith(session, id);
    expect(ownership.assertActivityOwner).toHaveBeenCalledWith(session, id);
  });

  it('rechaza parámetros que no contienen un UUID válido', async () => {
    // ARRANGE
    const access = { assertActive: vi.fn() };
    const ownership = { assertProposalOwner: vi.fn() };
    const invalid = context();
    invalid.request.params.id = 'invalid';

    // ACT + ASSERT
    await expect(new ProposalOwnerGuard(access as never, ownership as never).canActivate(invalid.execution)).rejects.toThrow();
    expect(ownership.assertProposalOwner).not.toHaveBeenCalled();
  });
});
