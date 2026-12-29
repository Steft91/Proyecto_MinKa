import { ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdentityClient } from './identity-client.js';

const userId = '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1';
const subject = 'google-subject-1';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function configure() {
  vi.stubEnv('IDENTITY_SERVICE_URL', 'http://identity.local/api/v1/');
  vi.stubEnv('IDENTITY_SERVICE_TOKEN', 'identity-fixture');
}

function account(overrides: Record<string, unknown> = {}) {
  return {
    google_subject: subject,
    perfil: { nombres: 'Stefy', apellidos: 'Diaz' },
    sesion: {
      id_usuario: userId, perfil_completo: true, estado: 'activo', correo_verificado: true,
      correo: 'stefy@example.test', mayor_edad: true,
    },
    ...overrides,
  };
}

describe('IdentityClient', () => {
  it('detecta si el servicio está habilitado y normaliza el estado de cuenta', async () => {
    // ARRANGE
    const client = new IdentityClient();
    vi.stubEnv('IDENTITY_SERVICE_URL', '  ');
    expect(client.enabled()).toBe(false);
    configure();
    const fetch = vi.fn().mockResolvedValue(Response.json({ cuenta_activa: false }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const state = await client.accountState(userId);

    // ASSERT
    expect(client.enabled()).toBe(true);
    expect(state).toBe('suspendido');
    expect(fetch.mock.calls[0]?.[0]).toBe(`http://identity.local/api/v1/internal/users/${userId}/eligibility`);
  });

  it('devuelve undefined cuando Identidad responde que el usuario no existe', async () => {
    // ARRANGE
    configure();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    // ACT + ASSERT
    await expect(new IdentityClient().accountSnapshot(userId)).resolves.toBeUndefined();
  });

  it('valida y devuelve la proyección de reputación', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn().mockResolvedValue(Response.json({
      cuenta_activa: true, reputacion: { puntos: 42, estrellas: 4.5, version: 3 },
    }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await new IdentityClient().accountSnapshot(userId);

    // ASSERT
    expect(result).toEqual({ estado: 'activo', reputacion: { puntos: 42, estrellas: 4.5, version: 3 } });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ headers: { 'x-minka-internal-token': 'identity-fixture' } });
  });

  it('rechaza configuración, UUID, respuesta HTTP, JSON y reputación inválidos', async () => {
    // ARRANGE
    const client = new IdentityClient();
    vi.stubEnv('IDENTITY_SERVICE_URL', '');
    await expect(client.accountSnapshot(userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ cuenta_activa: true }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ cuenta_activa: 'yes' }))
      .mockResolvedValueOnce(Response.json({ cuenta_activa: true, reputacion: { puntos: -1, estrellas: 5, version: 1 } }))
      .mockRejectedValueOnce(new Error('network down'));
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(client.accountSnapshot('not-a-uuid')).rejects.toBeInstanceOf(ServiceUnavailableException);
    for (let index = 0; index < 4; index += 1) {
      await expect(client.accountSnapshot(userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    }
  });

  it('envía solicitud autenticada y omite body para GET', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn().mockResolvedValue(Response.json(account()));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await new IdentityClient().request(subject, 'profile', 'GET', { ignorado: true });

    // ASSERT
    expect(result.google_subject).toBe(subject);
    expect(fetch).toHaveBeenCalledWith('http://identity.local/api/v1/internal/users/google/profile', expect.objectContaining({
      method: 'GET', headers: { 'x-minka-internal-token': 'identity-fixture', 'content-type': 'application/json' },
    }));
    expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty('body');
  });

  it('mapea los errores esperados de Identidad y el rechazo de mayoría de edad', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ message: 'La persona debe tener al menos 18 años.' }, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetch);
    const client = new IdentityClient();

    // ACT + ASSERT
    await expect(client.request(subject, 'register', 'POST', { nombre: 'A' })).rejects.toBeInstanceOf(HttpException);
    await expect(client.request(subject, 'profile', 'PATCH', { fecha_nacimiento: '2015-01-01' }))
      .rejects.toMatchObject({ status: 403, response: { codigo: 'MAYORIA_EDAD_REQUERIDA' } });
    await expect(client.request(subject, 'register', 'POST')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ nombre: 'A' }) });
  });

  it('distingue indisponibilidad, cuenta inconsistente y perfil inválido', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json(account({ google_subject: 'otro-subject' })))
      .mockResolvedValueOnce(Response.json(account({ sesion: { ...account().sesion, correo_verificado: false } })));
    vi.stubGlobal('fetch', fetch);
    const client = new IdentityClient();

    // ACT + ASSERT
    await expect(client.request(subject, 'profile', 'GET')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(client.request(subject, 'profile', 'GET')).rejects.toBeInstanceOf(ConflictException);
    await expect(client.request(subject, 'profile', 'GET')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
