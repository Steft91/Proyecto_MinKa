import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeMessage, GmailSender, gmailErrorCode } from '../dist/gmail.js';

test('codifica asunto y cuerpo en UTF-8 sin introducir encabezados', () => {
  const subject = 'Reprogramación de actividad 📅 · '.repeat(5).trim();
  const message = Buffer.from(encodeMessage('from@example.invalid', {
    to: 'to@example.invalid', subject, text: 'Confirmación en La Mena 2.',
  }), 'base64url').toString('utf8');
  const [headers, body] = message.split('\r\n\r\n');
  const decoded = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)]
    .map((entry) => Buffer.from(entry[1], 'base64').toString('utf8')).join('');
  assert.equal(decoded, subject);
  assert.match(headers, /Content-Transfer-Encoding: base64/);
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), 'Confirmación en La Mena 2.');
});

test('renueva en un 401, reutiliza el token y conserva códigos sin datos sensibles', async (t) => {
  for (const [key, value] of Object.entries({
    GMAIL_CLIENT_ID: 'test-client', GMAIL_CLIENT_SECRET: 'test-client-secret',
    GMAIL_REFRESH_TOKEN: 'test-refresh', GMAIL_SENDER_EMAIL: 'from@example.invalid',
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  let issued = 0;
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      return Response.json({ access_token: `fixture-${++issued}`, expires_in: 3600 });
    }
    sent++;
    if (sent === 1) return new Response(null, { status: 401 });
    assert.equal(options.headers.Authorization, 'Bearer fixture-2');
    return new Response(null, { status: sent === 4 ? 429 : 200 });
  });
  const sender = new GmailSender();
  const message = { to: 'to@example.invalid', subject: 'Evaluación', text: 'Confirmación.' };
  await sender.send(message);
  await sender.send(message);
  assert.equal(issued, 2);
  await assert.rejects(sender.send(message), (error) => gmailErrorCode(error) === 'GMAIL_SEND_HTTP_429');
});
