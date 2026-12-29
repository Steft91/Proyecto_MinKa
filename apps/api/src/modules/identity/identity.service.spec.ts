import { ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GoogleIdentityClaims } from './google-identity.types.js';
import { IdentityService } from './identity.service.js';

const userId = '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';

afterEach(() => vi.unstubAllEnvs());

function localUser(overrides: Record<string, unknown> = {}) {
  return {
    id_usuario: userId, google_subject: 'google-subject-1', correo: 'persona@example.test',
    correo_verificado: true, perfil_completo: true, estado: 'activo', puntos: 25,
    estrellas: { toNumber: () => 4.5 }, roles: [{ rol: { nombre: 'ciudadano' } }],
    persona: { nombres: 'Ana', apellidos: 'Pérez', fecha_nacimiento: new Date('1990-01-01T00:00:00.000Z'), sector_residencia: 'La Mena 2' },
    ...overrides,
  };
}

function setup(options: { user?: ReturnType<typeof localUser> | null } = {}) {
  vi.stubEnv('IDENTITY_SERVICE_URL', '');
  const user = options.user === undefined ? localUser() : options.user;
  const upsert = vi.fn().mockResolvedValue(user ?? localUser());
  const findUnique = vi.fn().mockResolvedValue(user);
  const update = vi.fn().mockResolvedValue(user ?? localUser());
  const prisma = { client: { usuario: { upsert, findUnique, update } } };
  const service = new IdentityService(prisma as never, { enabled: vi.fn(() => false) } as never);
  return { service, upsert, findUnique, update };
}

const claims: GoogleIdentityClaims = {
  sub: 'google-subject-1', email: 'persona@example.test', email_verified: true,
  given_name: 'Ana', family_name: 'Pérez', name: 'Ana Pérez',
};

describe('IdentityService: persistencia local', () => {
  it('registra el login de Google y proyecta una sesión con roles y reputación', async () => {
    // ARRANGE
    const { service, upsert } = setup();

    // ACT
    const session = await service.loginWithGoogle(claims);

    // ASSERT
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { google_subject: claims.sub },
      create: expect.objectContaining({ correo: claims.email, correo_verificado: true }),
      update: { correo: claims.email, correo_verificado: true },
    }));
    expect(session).toMatchObject({ id_usuario: userId, roles: ['ciudadano'], puntos: 25, estrellas: 4.5, mayor_edad: true });
  });

  it('rechaza iniciar sesión con una cuenta suspendida', async () => {
    // ARRANGE
    const { service } = setup({ user: localUser({ estado: 'suspendido' }) });

    // ACT + ASSERT
    await expect(service.loginWithGoogle(claims)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('busca una sesión por subject y rechaza cuentas desconocidas o suspendidas', async () => {
    // ARRANGE
    const active = setup();
    const missing = setup({ user: null });
    const suspended = setup({ user: localUser({ estado: 'suspendido' }) });

    // ACT + ASSERT
    await expect(active.service.getSessionByGoogleSubject(claims.sub)).resolves.toMatchObject({ id_usuario: userId });
    expect(active.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { google_subject: claims.sub } }));
    await expect(missing.service.getSessionByGoogleSubject(claims.sub)).rejects.toBeInstanceOf(NotFoundException);
    await expect(suspended.service.getSessionByGoogleSubject(claims.sub)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('actualiza el perfil y calcula mayoría de edad a partir de la fecha de nacimiento', async () => {
    // ARRANGE
    const user = localUser({ perfil_completo: true });
    const { service, update } = setup({ user });
    const profile = {
      nombres: '  Ana María ', apellidos: ' Pérez ', fecha_nacimiento: '1990-01-01', sector_residencia: ' La Mena 2 ',
    };

    // ACT
    const session = await service.completeProfile(userId, profile);

    // ASSERT
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_usuario: userId },
      data: expect.objectContaining({
        perfil_completo: true,
        persona: { update: expect.objectContaining({ nombres: 'Ana María', apellidos: 'Pérez', sector_residencia: 'La Mena 2' }) },
      }),
    }));
    expect(session.mayor_edad).toBe(true);
  });

  it('impide completar el perfil si la persona todavía es menor de edad', async () => {
    // ARRANGE
    const { service, update } = setup();
    const futureBirthDate = new Date();
    futureBirthDate.setUTCFullYear(futureBirthDate.getUTCFullYear() - 10);

    // ACT + ASSERT
    await expect(service.completeProfile(userId, {
      nombres: 'Menor', apellidos: 'Prueba', fecha_nacimiento: futureBirthDate.toISOString(), sector_residencia: 'Barrio',
    })).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});

function integratedSetup(options: { existing?: ReturnType<typeof localUser> | null; claimedSubject?: string | null; reputationVersion?: number } = {}) {
  vi.stubEnv('IDENTITY_SERVICE_URL', 'http://identity.local/api/v1');
  const existing = options.existing ?? null;
  const findUnique = vi.fn(async (args: { where: { google_subject?: string; id_usuario?: string } }) => {
    if (args.where.google_subject) return existing;
    return options.claimedSubject ? { google_subject: options.claimedSubject } : null;
  });
  const projected = localUser({ version_reputacion: options.reputationVersion ?? 1 });
  const create = vi.fn().mockResolvedValue(projected);
  const update = vi.fn().mockResolvedValue(projected);
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    usuario: { findUnique, create, update },
  };
  const prisma = {
    client: {
      $transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx),
      usuario: { upsert: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    },
  };
  const account = {
    google_subject: claims.sub,
    sesion: {
      id_usuario: userId, correo: claims.email, correo_verificado: true, perfil_completo: true,
      mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 25, estrellas: 4.5,
    },
    perfil: { nombres: 'Ana', apellidos: 'Pérez', fecha_nacimiento: '1990-01-01T00:00:00.000Z', sector_residencia: 'La Mena 2' },
    version_reputacion: 2,
  };
  const request = vi.fn().mockResolvedValue(account);
  const service = new IdentityService(prisma as never, { enabled: vi.fn(() => true), request } as never);
  return { service, tx, findUnique, create, update, request, account };
}

describe('IdentityService: sincronización con Identidad', () => {
  it('crea proyección local con UUID y reputación oficial la primera vez', async () => {
    // ARRANGE
    const { service, tx, create, request, account } = integratedSetup();

    // ACT
    const result = await service.loginWithGoogle(claims);

    // ASSERT
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(claims.sub, 'login', 'POST', expect.objectContaining({ sub: claims.sub, cuenta_preexistente: undefined }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ id_usuario: account.sesion.id_usuario, google_subject: claims.sub, version_reputacion: 2, puntos: 25, estrellas: 4.5 }),
    }));
    expect(result).toMatchObject({ id_usuario: userId, mayor_edad: true, estrellas: 4.5 });
  });

  it('actualiza perfil y estado sin retroceder una proyección de reputación más reciente', async () => {
    // ARRANGE
    const existing = localUser({ version_reputacion: 5 });
    const { service, update, request } = integratedSetup({ existing, reputationVersion: 2 });

    // ACT
    await service.loginWithGoogle(claims);

    // ASSERT
    expect(request).toHaveBeenCalledWith(claims.sub, 'login', 'POST', expect.objectContaining({
      cuenta_preexistente: expect.objectContaining({ id_usuario: userId, estado: 'activo', perfil: expect.objectContaining({ nombres: 'Ana' }) }),
    }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id_usuario: userId },
      data: expect.not.objectContaining({ version_reputacion: expect.anything(), puntos: expect.anything(), estrellas: expect.anything() }),
    }));
  });

  it('rechaza cuando el UUID de Identidad no coincide con la cuenta local', async () => {
    // ARRANGE
    const differentUser = localUser({ id_usuario: 'a12b3717-3878-48b1-a4a6-2bf73bf33430' });
    const { service, create, update } = integratedSetup({ existing: differentUser });

    // ACT + ASSERT
    await expect(service.loginWithGoogle(claims)).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('rechaza reclamar un UUID local ya asociado a otro subject de Google', async () => {
    // ARRANGE
    const { service, create } = integratedSetup({ claimedSubject: 'different-google-subject' });

    // ACT + ASSERT
    await expect(service.loginWithGoogle(claims)).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });
});
