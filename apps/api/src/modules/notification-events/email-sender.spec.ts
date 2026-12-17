import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GmailApiEmailSender } from './email-sender.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GmailApiEmailSender', () => {
  it('rechaza el envío cuando faltan credenciales', async () => {
    // ARRANGE
    vi.stubEnv('GMAIL_ACCESS_TOKEN', '');
    vi.stubEnv('GMAIL_SENDER_EMAIL', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(new GmailApiEmailSender().send({ to: 'user@example.test', subject: 'Minka', text: 'Aviso' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechaza credencial de acceso ausente y remitente vacío por separado', async () => {
    // ARRANGE
    const sender = new GmailApiEmailSender();
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(sender.send({ to: 'user@example.test', subject: 'Minka', text: 'Aviso' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    vi.stubEnv('GMAIL_ACCESS_TOKEN', '');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'minka@example.test');
    await expect(sender.send({ to: 'user@example.test', subject: 'Minka', text: 'Aviso' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechaza direcciones inválidas antes de llamar a Gmail', async () => {
    // ARRANGE
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'minka@example.test');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    await expect(new GmailApiEmailSender().send({ to: 'no es correo', subject: 'Aviso', text: 'Texto' }))
      .rejects.toThrow('GMAIL_INVALID_ADDRESS');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechaza remitente inválido y neutraliza saltos de línea en el asunto', async () => {
    // ARRANGE
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'correo no válido');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const sender = new GmailApiEmailSender();

    // ACT + ASSERT
    await expect(sender.send({ to: 'persona@example.test', subject: 'Aviso', text: 'Texto' })).rejects.toThrow('GMAIL_INVALID_ADDRESS');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'minka@example.test');
    fetch.mockResolvedValue(new Response(null, { status: 200 }));
    await sender.send({ to: 'persona@example.test', subject: 'Primera línea\r\nBcc: atacante@example.test', text: '' });
    const [, options] = fetch.mock.calls[0] as [string, RequestInit];
    const raw = JSON.parse(options.body as string) as { raw: string };
    const mime = Buffer.from(raw.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
    expect(mime).toContain('Subject: =?UTF-8?B?');
    expect(mime).not.toContain('\r\nBcc: atacante@example.test');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('envía MIME UTF-8 codificado en URL-safe base64', async () => {
    // ARRANGE
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'minka@example.test');
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    // ACT
    await new GmailApiEmailSender().send({
      to: 'persona@example.test', subject: 'Notificación de MinKa: actividad aprobada', text: '¡Hola!\nTu actividad fue aprobada.',
    });

    // ASSERT
    expect(fetch).toHaveBeenCalledOnce();
    const [url, options] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/users/me/messages/send');
    expect(options).toMatchObject({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer fixture-token' }) });
    const requestBody = JSON.parse(options.body as string) as { raw: string };
    expect(requestBody.raw).toMatch(/^[A-Za-z0-9_-]+$/);
    const mime = Buffer.from(requestBody.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
    expect(mime).toContain('To: persona@example.test');
    expect(mime).toContain('charset="UTF-8"');
    const mimeBody = mime.split('\r\n\r\n')[1] ?? '';
    expect(Buffer.from(mimeBody, 'base64').toString()).toContain('¡Hola!');
    expect(mime).toContain('=?UTF-8?B?');
  });

  it('propaga el rechazo de Gmail para que el outbox pueda reintentar', async () => {
    // ARRANGE
    vi.stubEnv('GMAIL_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('GMAIL_SENDER_EMAIL', 'minka@example.test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })));

    // ACT + ASSERT
    await expect(new GmailApiEmailSender().send({ to: 'persona@example.test', subject: 'Aviso', text: 'Texto' }))
      .rejects.toThrow('Gmail rechazó el envío.');
  });
});
