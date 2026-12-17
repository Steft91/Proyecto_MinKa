import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationEventsService } from './notification-events.service.js';

const eventRow = {
  id_evento: 'event-1',
  id_destinatario: 'user-1',
  evento_clave: 'activity:1:published',
  payload_json: { tipo_evento: 'actividad_publicada', titulo: 'Actividad', mensaje: 'Publicada' },
  intentos: 1,
};

function setup({ rows = [eventRow], recipient = { correo: 'person@example.invalid' } } = {}) {
  const tx = {
    eventoNotificacion: {
      upsert: vi.fn().mockResolvedValue({ ...eventRow }),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...eventRow, ...data })),
    },
    envioCorreo: {
      upsert: vi.fn().mockResolvedValue({ id_envio: 'mail-1' }),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({
        id_envio: 'mail-1', destinatario: 'person@example.invalid', asunto: 'Aviso',
        cuerpo: 'Mensaje', intentos: 1, ...data,
      })),
    },
    usuario: { findUnique: vi.fn().mockResolvedValue(recipient) },
    $queryRaw: vi.fn().mockResolvedValue(rows),
  };
  const prisma = {
    client: {
      $transaction: vi.fn((work: (transaction: typeof tx) => unknown) => work(tx)),
      eventoNotificacion: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      envioCorreo: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      usuario: { findUnique: vi.fn().mockResolvedValue(recipient) },
    },
  };
  const emailSender = { send: vi.fn().mockResolvedValue(undefined) };
  const service = new NotificationEventsService(prisma as never, emailSender as never);
  return { service, prisma, tx, emailSender };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('NotificationEventsService: persistencia y entrega de avisos', () => {
  it('guarda el evento idempotente y crea correo cuando encuentra al destinatario', async () => {
    // ARRANGE
    const { service, tx } = setup();
    const event = {
      evento_clave: 'activity:1:published', id_destinatario: 'user-1',
      titulo: 'Actividad', mensaje: 'Publicada', tipo_evento: 'actividad_publicada',
    };

    // ACT
    const result = await service.enqueue(event as never, tx as never);

    // ASSERT
    expect(result.id_evento).toBe('event-1');
    expect(tx.eventoNotificacion.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { evento_clave: event.evento_clave },
      update: {},
    }));
    expect(tx.envioCorreo.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ destinatario: 'person@example.invalid', asunto: 'Actividad' }),
    }));
  });

  it('conserva el aviso interno aunque el destinatario no tenga correo local', async () => {
    // ARRANGE
    const { service, tx } = setup({ recipient: null });

    // ACT
    await service.enqueue({ evento_clave: 'event-2', id_destinatario: 'user-2' } as never, tx as never);

    // ASSERT
    expect(tx.eventoNotificacion.upsert).toHaveBeenCalledOnce();
    expect(tx.envioCorreo.upsert).not.toHaveBeenCalled();
  });

  it('no despacha si falta URL o token de Notificaciones', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', '');
    vi.stubEnv('NOTIFICATIONS_SERVICE_TOKEN', '');
    vi.stubEnv('MINKA_NOTIFICATIONS_URL', '');
    vi.stubEnv('MINKA_NOTIFICATIONS_TOKEN', '');
    const { service, prisma } = setup();

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });

  it('devuelve false si la cola no tiene eventos disponibles', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', 'http://notifications.local/api/v1');
    vi.stubEnv('NOTIFICATIONS_SERVICE_TOKEN', 'fixture-token');
    const { service, prisma } = setup({ rows: [] });

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(false);
    expect(prisma.client.eventoNotificacion.updateMany).not.toHaveBeenCalled();
  });

  it('entrega al microservicio con acuse correcto y confirma el outbox', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', 'http://notifications.local/api/v1/');
    vi.stubEnv('NOTIFICATIONS_SERVICE_TOKEN', 'fixture-token');
    const { service, prisma } = setup();
    const fetch = vi.fn().mockResolvedValue(Response.json({ notificacion: {
      evento_clave: eventRow.evento_clave, id_destinatario: eventRow.id_destinatario,
    } }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(fetch).toHaveBeenCalledWith('http://notifications.local/api/v1/notifications', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer fixture-token', 'Idempotency-Key': eventRow.evento_clave }),
    }));
    expect(prisma.client.eventoNotificacion.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ estado: 'entregada', token_reclamo: null, ultimo_error: null }),
    }));
  });

  it('usa el gateway legado y exige acuse aceptado', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', '');
    vi.stubEnv('NOTIFICATIONS_SERVICE_TOKEN', '');
    vi.stubEnv('MINKA_NOTIFICATIONS_URL', 'http://gateway.local/events');
    vi.stubEnv('MINKA_NOTIFICATIONS_TOKEN', 'legacy-token');
    const { service } = setup();
    const fetch = vi.fn().mockResolvedValue(Response.json({ evento_clave: eventRow.evento_clave, aceptada: true }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(fetch).toHaveBeenCalledWith('http://gateway.local/events', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer legacy-token' }),
    }));
  });

  it('devuelve el evento a pendiente si falta el destinatario de un evento para el servicio', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', 'http://notifications.local/api/v1');
    vi.stubEnv('NOTIFICATIONS_SERVICE_TOKEN', 'fixture-token');
    const { service, prisma } = setup({ recipient: null });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    // ACT
    const result = await service.dispatchOne();

    // ASSERT
    expect(result).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(prisma.client.eventoNotificacion.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ estado: 'pendiente', ultimo_error: expect.any(String) }),
    }));
  });

  it('reintenta un correo que falla y guarda el error sin perder el aviso', async () => {
    // ARRANGE
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', '');
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-gmail-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'sender@example.invalid');
    const { service, prisma, emailSender } = setup({ rows: [{
      id_envio: 'mail-1', id_evento: 'event-1', destinatario: 'person@example.invalid',
      asunto: 'Aviso', cuerpo: 'Mensaje', intentos: 1,
    }] });
    emailSender.send.mockRejectedValue(new Error('Gmail no disponible'));

    // ACT
    const result = await service.dispatchEmailOne();

    // ASSERT
    expect(result).toBe(true);
    expect(emailSender.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'person@example.invalid' }));
    expect(prisma.client.envioCorreo.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ estado: 'pendiente', ultimo_error: expect.any(String) }),
    }));
  });

  it('no intenta Gmail cuando Notificaciones externo está configurado o faltan credenciales', async () => {
    // ARRANGE
    const { service, prisma } = setup();
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', 'http://notifications.local/api/v1');
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'sender@example.invalid');

    // ACT
    const externalServiceResult = await service.dispatchEmailOne();
    vi.stubEnv('NOTIFICATIONS_SERVICE_URL', '');
    vi.stubEnv('GMAIL_ACCESS_TOKEN', '');
    const missingCredentialsResult = await service.dispatchEmailOne();

    // ASSERT
    expect(externalServiceResult).toBe(false);
    expect(missingCredentialsResult).toBe(false);
    expect(prisma.client.$transaction).not.toHaveBeenCalled();
  });

  it('detiene y libera los dos intervalos de despacho', () => {
    // ARRANGE
    vi.stubEnv('NODE_ENV', 'development');
    vi.useFakeTimers();
    const { service } = setup();

    // ACT
    service.onModuleInit();
    service.onModuleDestroy();

    // ASSERT
    expect(vi.getTimerCount()).toBe(0);
  });
});
