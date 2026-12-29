import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it } from 'vitest';
import { AccessControlService } from './access-control.service.js';

const session: SesionActual = {
  id_usuario: 'user-1', correo: 'user@example.test', correo_verificado: true, perfil_completo: true,
  mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 4,
};

describe('AccessControlService', () => {
  it('permite participar y proponer a una cuenta activa con más de 2,5 estrellas', () => {
    // ARRANGE
    const access = new AccessControlService();

    // ACT + ASSERT
    expect(access.getPermissions(session)).toEqual({ puede_participar: true, puede_proponer: true, puede_administrar: false });
    expect(access.canParticipate(session)).toBe(true);
    expect(access.canPropose(session)).toBe(true);
    expect(() => access.assertActive(session)).not.toThrow();
    expect(() => access.assertCanPropose(session)).not.toThrow();
  });

  it('permite administrar solo si la cuenta tiene el rol correspondiente', () => {
    // ARRANGE
    const access = new AccessControlService();
    const admin = { ...session, roles: ['administrador'] } as SesionActual;

    // ACT + ASSERT
    expect(access.getPermissions(admin).puede_administrar).toBe(true);
    expect(() => access.assertAdmin(admin)).not.toThrow();
    expect(() => access.assertAdmin(session)).toThrow(ForbiddenException);
  });

  it('requiere más de 2,5 estrellas para proponer, aunque permita participar', () => {
    // ARRANGE
    const access = new AccessControlService();
    const lowReputation = { ...session, estrellas: 2.5 };

    // ACT + ASSERT
    expect(access.getPermissions(lowReputation)).toMatchObject({ puede_participar: true, puede_proponer: false });
    expect(() => access.assertCanPropose(lowReputation)).toThrow(ForbiddenException);
  });

  it('bloquea cuentas sin sesión, correo verificado, perfil completo o mayoría de edad', () => {
    // ARRANGE
    const access = new AccessControlService();
    const blocked = [
      undefined,
      { ...session, correo_verificado: false },
      { ...session, perfil_completo: false },
      { ...session, mayor_edad: false },
    ];

    // ACT + ASSERT
    for (const candidate of blocked) {
      expect(access.getPermissions(candidate)).toEqual({ puede_participar: false, puede_proponer: false, puede_administrar: false });
      expect(() => access.assertActive(candidate)).toThrow(candidate ? ForbiddenException : UnauthorizedException);
    }
  });

  it('bloquea estado suspendido, cero estrellas y reputación fuera de rango', () => {
    // ARRANGE
    const access = new AccessControlService();
    const blocked = [
      { ...session, estado: 'suspendido' as const },
      { ...session, estrellas: 0 },
      { ...session, estrellas: 6 },
      { ...session, estrellas: Number.NaN },
    ];

    // ACT + ASSERT
    for (const candidate of blocked) {
      expect(access.canParticipate(candidate)).toBe(false);
      expect(() => access.assertActive(candidate)).toThrow(ForbiddenException);
    }
  });
});
