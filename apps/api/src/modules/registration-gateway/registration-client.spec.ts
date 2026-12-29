import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistrationClient } from './registration-client.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('RegistrationClient: configuración y protocolo HTTP', () => {
  it('indica si la integración está habilitada', () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', ' ');

    // ACT + ASSERT
    expect(client.enabled()).toBe(false);
    vi.stubEnv('REGISTRATION_SERVICE_URL', ' http://registration.local/api/v1 ');
    expect(client.enabled()).toBe(true);
  });

  it('rechaza la solicitud cuando falta URL o token interno', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', '');

    // ACT + ASSERT
    await expect(client.request('registrations/me', 'GET')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('envía encabezados de servicio, usuario y body JSON, y devuelve el JSON del servicio', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1/');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-token');
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'registration-1' }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await client.request('activities/a1/registrations', 'POST', {
      userId: 'user-1', body: { motivo: 'prueba' },
    });

    // ASSERT
    expect(result).toEqual({ id: 'registration-1' });
    expect(fetch).toHaveBeenCalledWith(new URL('http://registration.local/api/v1/activities/a1/registrations'), expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        'x-minka-internal-token': 'fixture-token',
        'x-minka-user-id': 'user-1',
        'content-type': 'application/json',
      }),
      body: JSON.stringify({ motivo: 'prueba' }),
    }));
  });

  it('no agrega encabezados de usuario ni body en un GET', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-token');
    const fetch = vi.fn().mockResolvedValue(Response.json([]));
    vi.stubGlobal('fetch', fetch);

    // ACT
    await client.request('registrations/me', 'GET');

    // ASSERT
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toEqual({ 'x-minka-internal-token': 'fixture-token' });
    expect(init).not.toHaveProperty('body');
  });

  it('traduce errores HTTP de negocio y usa el mensaje alternativo si falta detalle', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-token');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ codigo: 'CUPO_AGOTADO', mensaje: 'Sin cupos' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({}, { status: 403 }));
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(client.request('activities/a1/registrations', 'POST', { body: {} }))
      .rejects.toMatchObject({ status: 409, response: { codigo: 'CUPO_AGOTADO', mensaje: 'Sin cupos' } });
    await expect(client.request('activities/a1/registrations', 'POST', { body: {} }))
      .rejects.toMatchObject({ status: 403, response: { codigo: 'INSCRIPCION_RECHAZADA', mensaje: 'El servicio rechazó la solicitud.' } });
  });

  it('convierte un error HTTP no reconocido en indisponibilidad', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 500 })));

    // ACT + ASSERT
    await expect(client.request('registrations/me', 'GET')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('traduce fallos de red y conserva null cuando el JSON de respuesta no es válido', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.stubEnv('REGISTRATION_SERVICE_URL', 'http://registration.local/api/v1');
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-token');
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error('connection refused'))
      .mockResolvedValueOnce(new Response('not json', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(client.request('registrations/me', 'GET')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(client.request('registrations/me', 'GET')).resolves.toBeNull();
  });
});

describe('RegistrationClient: proyecciones y listas', () => {
  it('normaliza el resumen del usuario y omite los datos parciales de actividad', () => {
    // ARRANGE
    const client = new RegistrationClient();
    const entry = {
      id_inscripcion: 'entry-1', id_usuario: 'user-1', id_actividad: 'activity-1', estado: 'activa',
      inscrita_en: '2026-12-10T10:00:00.000Z', cancelada_en: null, penalizacion_pendiente: false,
      actividad: { titulo: 'Jornada', inicio: '2026-12-20T10:00:00.000Z', publicada: true, detalle_interno: 'omitido' },
    };

    // ACT
    const result = client.summary(entry, 'user-1');

    // ASSERT
    expect(result).toMatchObject({ id_inscripcion: 'entry-1', actividad: { titulo: 'Jornada', publicada: true } });
    expect(result.actividad).not.toHaveProperty('detalle_interno');
    expect(() => client.summary(entry, 'otro-usuario')).toThrow(ServiceUnavailableException);
    expect(() => client.summary(null, 'user-1')).toThrow(ServiceUnavailableException);
  });

  it('consulta disponibilidad por lotes de cien y descarta cupos inválidos o ajenos', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    const ids = Array.from({ length: 101 }, (_, index) => `activity-${index}`);
    const request = vi.spyOn(client, 'request')
      .mockResolvedValueOnce([
        { id_actividad: ids[0], cupos_disponibles: 4 },
        { id_actividad: ids[1], cupos_disponibles: -1 },
        { id_actividad: 'foreign', cupos_disponibles: 9 },
        { id_actividad: ids[2], cupos_disponibles: 1.5 },
      ])
      .mockResolvedValueOnce([{ id_actividad: ids[100], cupos_disponibles: 0 }]);

    // ACT
    const result = await client.availability(ids);

    // ASSERT
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[2]?.body).toEqual({ actividades: ids.slice(0, 100) });
    expect(result).toEqual(new Map([[ids[0], 4], [ids[100], 0]]));
  });

  it('rechaza la respuesta de disponibilidad que no es una lista', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.spyOn(client, 'request').mockResolvedValue({});

    // ACT + ASSERT
    await expect(client.availability(['activity-1'])).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('filtra el roster a inscripciones activas con identificadores válidos', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.spyOn(client, 'request').mockResolvedValue([
      { id_inscripcion: 'entry-1', id_usuario: 'user-1', estado: 'activa' },
      { id_inscripcion: 'entry-2', id_usuario: 'user-2', estado: 'cancelada' },
      { id_inscripcion: 3, id_usuario: 'user-3', estado: 'activa' },
      null,
    ]);

    // ACT
    const result = await client.attendanceRoster('activity-1');

    // ASSERT
    expect(result).toEqual([{ id_inscripcion: 'entry-1', id_usuario: 'user-1', estado: 'activa' }]);
  });

  it('rechaza una respuesta de roster que no es una lista', async () => {
    // ARRANGE
    const client = new RegistrationClient();
    vi.spyOn(client, 'request').mockResolvedValue(null);

    // ACT + ASSERT
    await expect(client.attendanceRoster('activity-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
