import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReputationClient } from './reputation-client.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function configureReputation() {
  vi.stubEnv('REPUTATION_SERVICE_URL', 'http://reputation.local/api/v1/');
  vi.stubEnv('REPUTATION_SERVICE_TOKEN', 'reputation-fixture');
}

describe('ReputationClient: historial', () => {
  it('rechaza configuración incompleta antes de llamar al servicio', async () => {
    // ARRANGE
    const client = new ReputationClient();
    vi.stubEnv('REPUTATION_SERVICE_URL', '');
    vi.stubEnv('REPUTATION_SERVICE_TOKEN', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(client.history('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('trata 404 como historial vacío', async () => {
    // ARRANGE
    configureReputation();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT
    const result = await client.history('user 1');

    // ASSERT
    expect(result).toEqual([]);
    expect(fetch).toHaveBeenCalledWith('http://reputation.local/api/v1/reputation/user%201', expect.objectContaining({
      headers: { authorization: 'Bearer reputation-fixture' },
    }));
  });

  it('rechaza fallo HTTP, error de red y JSON sin lista de movimientos', async () => {
    // ARRANGE
    configureReputation();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(Response.json({ saldo: 10 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT + ASSERT
    await expect(client.history('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(client.history('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(client.history('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('filtra filas inválidas y normaliza estrellas numéricas', async () => {
    // ARRANGE
    configureReputation();
    const valid = {
      id_movimiento: 'move-1', evento_id: 'event-1', tipo: 'participacion', puntos_delta: 10,
      estrellas_delta: '0.5', puntos_despues: 10, estrellas_despues: '5', motivo: null,
      creado_en: '2026-12-17T00:00:00.000Z',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ movimientos: [valid, { ...valid, puntos_delta: 1.5 }, null] })));
    const client = new ReputationClient();

    // ACT
    const result = await client.history('user-1');

    // ASSERT
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ estrellas_delta: 0.5, estrellas_despues: 5, puntos_delta: 10 });
  });
});

describe('ReputationClient: aplicación y proyección del saldo', () => {
  const movement = {
    id_usuario: 'user-1', evento_clave: 'activity:1:completed', tipo: 'participacion' as const,
    puntos_delta: 10, estrellas_delta_tenths: 5,
  };

  it('rechaza la aplicación si Reputación no está configurado', async () => {
    // ARRANGE
    const client = new ReputationClient();
    vi.stubEnv('REPUTATION_SERVICE_URL', '');
    vi.stubEnv('REPUTATION_SERVICE_TOKEN', '');

    // ACT + ASSERT
    await expect(client.apply(movement)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('rechaza si Reputación no acepta el movimiento y no solicita el saldo', async () => {
    // ARRANGE
    configureReputation();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT + ASSERT
    await expect(client.apply(movement)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('detecta un saldo inválido después de que el movimiento fue aplicado', async () => {
    // ARRANGE
    configureReputation();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ puntos: 'diez', estrellas: 5, version: 2 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT + ASSERT
    await expect(client.apply(movement)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reporta que Identidad falta después de guardar el movimiento', async () => {
    // ARRANGE
    configureReputation();
    vi.stubEnv('IDENTITY_SERVICE_URL', '');
    vi.stubEnv('IDENTITY_SERVICE_TOKEN', '');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ puntos: 10, estrellas: '5', version: 1 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT + ASSERT
    await expect(client.apply(movement)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('aplica el evento y envía la proyección versionada a Identidad', async () => {
    // ARRANGE
    configureReputation();
    vi.stubEnv('IDENTITY_SERVICE_URL', 'http://identity.local/api/v1/');
    vi.stubEnv('IDENTITY_SERVICE_TOKEN', 'identity-fixture');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ puntos: 10, estrellas: '4.5', version: 3 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT
    await client.apply(movement);

    // ASSERT
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0]?.[0]).toBe('http://reputation.local/api/v1/reputation/movements');
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST', headers: expect.objectContaining({ authorization: 'Bearer reputation-fixture' }),
      body: JSON.stringify(movement),
    });
    expect(fetch.mock.calls[2]?.[0]).toBe('http://identity.local/api/v1/internal/users/user-1/reputation');
    expect(fetch.mock.calls[2]?.[1]).toMatchObject({
      method: 'PUT',
      headers: expect.objectContaining({ 'x-minka-internal-token': 'identity-fixture', 'x-minka-reputation-token': 'reputation-fixture' }),
      body: JSON.stringify({ puntos: 10, estrellas: 4.5, version: 3 }),
    });
  });

  it('permite reintentar la proyección si Identidad responde con error', async () => {
    // ARRANGE
    configureReputation();
    vi.stubEnv('IDENTITY_SERVICE_URL', 'http://identity.local/api/v1');
    vi.stubEnv('IDENTITY_SERVICE_TOKEN', 'identity-fixture');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ puntos: 10, estrellas: 5, version: 1 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const client = new ReputationClient();

    // ACT + ASSERT
    await expect(client.apply(movement)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
