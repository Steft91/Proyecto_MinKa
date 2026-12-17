import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { NotificationService } from '../dist/notification.service.js';

test('Notificaciones: registra aviso y correo dentro de la transacción', async () => {
  // ARRANGE
  const notification = { id_notificacion: 'notification-1' };
  const email = { id_envio: 'email-1' };
  const calls = [];
  const tx = {
    notificacion: { upsert: async (args) => { calls.push(['notification', args]); return notification; } },
    envioCorreo: { upsert: async (args) => { calls.push(['email', args]); return email; } },
  };
  const service = new NotificationService({ client: { $transaction: async (callback) => callback(tx) } });
  const input = {
    evento_clave: 'registration:fixture:created',
    id_destinatario: 'user-fixture',
    destinatario_correo: 'user@example.invalid',
    titulo: 'Inscripción confirmada',
    mensaje: 'Tu cupo está reservado.',
    payload: { activityId: 'activity-fixture' },
  };

  // ACT
  const result = await service.enqueue(input);

  // ASSERT
  assert.equal(result.notificacion, notification);
  assert.equal(result.correo, email);
  assert.deepEqual(calls.map(([entity]) => entity), ['notification', 'email']);
  assert.equal(calls[0][1].where.evento_clave, input.evento_clave);
  assert.equal(calls[1][1].where.evento_clave, input.evento_clave);
});

test('Notificaciones: solo el destinatario dueño puede marcar un aviso como leído', async () => {
  // ARRANGE
  const service = new NotificationService({
    client: { notificacion: { updateMany: async () => ({ count: 0 }) } },
  });

  // ACT + ASSERT
  await assert.rejects(
    service.markRead('user-1', 'notification-owned-by-someone-else'),
    (error) => error instanceof NotFoundException,
  );
});

test('Notificaciones: marca como leído un aviso que pertenece al usuario', async () => {
  // ARRANGE
  let query;
  const service = new NotificationService({
    client: { notificacion: { updateMany: async (args) => { query = args; return { count: 1 }; } } },
  });

  // ACT
  const result = await service.markRead('user-1', 'notification-1');

  // ASSERT
  assert.deepEqual(query.where, { id_notificacion: 'notification-1', id_destinatario: 'user-1' });
  assert.deepEqual(result, { id_notificacion: 'notification-1', leida: true });
});

test('Notificaciones: conserva el aviso interno si Gmail no está configurado', async (t) => {
  // ARRANGE
  const previous = process.env.GMAIL_SENDER_EMAIL;
  delete process.env.GMAIL_SENDER_EMAIL;
  t.after(() => {
    if (previous === undefined) delete process.env.GMAIL_SENDER_EMAIL;
    else process.env.GMAIL_SENDER_EMAIL = previous;
  });
  const service = new NotificationService({ client: {} });

  // ACT
  const result = await service.dispatchOne();

  // ASSERT
  assert.equal(result, false);
});
