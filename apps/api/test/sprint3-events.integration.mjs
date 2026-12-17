import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule as ApiModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { PrismaService as ApiPrisma } from '../dist/database/prisma.service.js';
import { GoogleTokenVerifier } from '../dist/modules/identity/google-token-verifier.js';
import { NotificationEventsService } from '../dist/modules/notification-events/notification-events.service.js';
import { AppModule as IdentityModule } from '../../services/identity-service/dist/app.module.js';
import { AppModule as RegistrationModule } from '../../services/registration-service/dist/app.module.js';
import { RegistrationService, withinLateCancellationWindow } from '../../services/registration-service/dist/registration.service.js';
import { RegistrationEventDeliveryService } from '../../services/registration-service/dist/registration-event-delivery.service.js';
import { PrismaService as RegistrationPrisma } from '../../services/registration-service/dist/database/prisma.service.js';
import { AppModule as ReputationModule } from '../../services/reputation-service/dist/app.module.js';
import { PrismaService as ReputationPrisma } from '../../services/reputation-service/dist/database/prisma.service.js';
import { AppModule as NotificationsModule } from '../../services/notifications-service/dist/app.module.js';
import { PrismaService as NotificationsPrisma } from '../../services/notifications-service/dist/database/prisma.service.js';

const hour = 3600000;
const applications = [];
const isolated = {
  DATABASE_URL: 'api', IDENTITY_DATABASE_URL: 'identity', REGISTRATION_DATABASE_URL: 'registration',
  REPUTATION_DATABASE_URL: 'reputation', NOTIFICATIONS_DATABASE_URL: 'notifications',
};
let api, apiDb, identityUrl, reputationDb, registration, regDb, delivery, noticesDb, noticeWorker;
const realFetch = globalThis.fetch;
const identityHeaders = { 'x-minka-internal-token': 'fixture-id', 'content-type': 'application/json' };
const header = (account) => ({ Authorization: `Bearer ${account.subject}` });

async function start(module) {
  const app = await NestFactory.create(module, { logger: false });
  applications.push(app);
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  return { app, url: (await app.getUrl()) + '/api/v1' };
}

before(async () => {
  for (const [key, suffix] of Object.entries(isolated)) {
    const url = new URL(process.env[key]);
    assert.equal(url.hostname, '127.0.0.1');
    assert.match(url.pathname, new RegExp(`^/s3_blockers_${suffix}(?:_v[0-9]+)?$`));
  }
  Object.assign(process.env, {
    NODE_ENV: 'test', IDENTITY_SERVICE_TOKEN: 'fixture-id', IDENTITY_STATE_TOKEN: 'fixture-state',
    REGISTRATION_SERVICE_TOKEN: 'fixture-reg', REPUTATION_SERVICE_TOKEN: 'fixture-rep',
    NOTIFICATIONS_SERVICE_TOKEN: 'fixture-notice', GMAIL_ACCESS_TOKEN: '', GMAIL_REFRESH_TOKEN: '',
    MINKA_EVALUATION_URL: '', GEMINI_API_KEY: '', MINKA_NOTIFICATIONS_URL: '',
    REGISTRATION_SERVICE_URL: '', REGISTRATION_EVENTS_API_URL: '', IDENTITY_GATEWAY_ONLY: 'true',
  });
  const identity = await start(IdentityModule);
  identityUrl = process.env.IDENTITY_SERVICE_URL = identity.url;
  const rep = await start(ReputationModule);
  process.env.REPUTATION_SERVICE_URL = rep.url;
  reputationDb = rep.app.get(ReputationPrisma).client;
  const notices = await start(NotificationsModule);
  process.env.NOTIFICATIONS_SERVICE_URL = notices.url;
  noticesDb = notices.app.get(NotificationsPrisma).client;
  const reg = await start(RegistrationModule);
  process.env.REGISTRATION_SERVICE_URL = reg.url;
  regDb = reg.app.get(RegistrationPrisma).client;
  registration = reg.app.get(RegistrationService);
  delivery = reg.app.get(RegistrationEventDeliveryService);

  const fixture = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(GoogleTokenVerifier)
    .useValue({ verify: (sub) => Promise.resolve({ sub, email: 'fixture@example.invalid', email_verified: true }) })
    .compile();
  const app = fixture.createNestApplication({ logger: false });
  applications.push(app);
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  process.env.REGISTRATION_EVENTS_API_URL = (await app.getUrl()) + '/api/v1';
  api = request(app.getHttpServer());
  apiDb = app.get(ApiPrisma).client;
  noticeWorker = app.get(NotificationEventsService);
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const app of applications.reverse()) await app.close();
});

async function user() {
  const subject = randomUUID();
  const login = await api.post('/api/v1/auth/google').send({ idToken: subject }).expect(201);
  const account = { subject, id: login.body.id_usuario };
  await api.patch('/api/v1/profile/me').set(header(account)).send({
    nombres: 'Prueba', apellidos: 'Eventos', fecha_nacimiento: '2000-01-01', sector_residencia: 'Sector sintético',
  }).expect(200);
  await sync(account);
  return account;
}

async function sync(account) {
  const response = await fetch(`${identityUrl}/internal/users/${account.id}/eligibility`, { headers: identityHeaders });
  assert.equal(response.status, 200);
  const { reputacion: _saldo, ...projection } = await response.json();
  await registration.upsertEligibilityProjection(account.id, projection);
  return projection;
}

async function change(account, estado, thenSync = true) {
  const response = await fetch(`${identityUrl}/internal/users/${account.id}/state`, {
    method: 'PUT', headers: { ...identityHeaders, 'x-minka-state-token': 'fixture-state' },
    body: JSON.stringify({ estado }),
  });
  assert.equal(response.status, 200);
  if (thenSync) return sync(account);
}

async function reserve(account, start) {
  const id = randomUUID();
  await registration.upsertActivityProjection(id, {
    titulo: 'Actividad sintética', inicio: new Date(start).toISOString(), cupo_maximo: 1, publicada: true, version: 1,
  });
  return registration.create(account.id, id);
}

async function drain(worker) {
  for (let i = 0; i < 40; i++) if (!(await worker.dispatchOne())) return;
  throw new Error('La prueba no terminó de drenar su cola aislada.');
}

void test('RN-06 clasifica más de 24 h, exactamente 24 h y menos de 24 h', () => {
  const now = new Date('2030-01-01T00:00:00.000Z');
  assert.equal(withinLateCancellationWindow(new Date(+now + 24 * hour + 1), now), false);
  assert.equal(withinLateCancellationWindow(new Date(+now + 24 * hour), now), true);
  assert.equal(withinLateCancellationWindow(new Date(+now + 24 * hour - 1), now), true);
});

void test('una inscripción activa no se duplica y el último cupo no se sobrevende', async () => {
  const first = await user();
  const second = await user();
  const activityId = randomUUID();
  await registration.upsertActivityProjection(activityId, {
    titulo: 'Cupo único', inicio: new Date(Date.now() + hour).toISOString(),
    cupo_maximo: 1, publicada: true, version: 1,
  });
  const booking = await registration.create(first.id, activityId);

  await assert.rejects(registration.create(first.id, activityId), { status: 409 });
  await assert.rejects(registration.create(second.id, activityId), { status: 409 });
  assert.equal((await registration.getAvailability([activityId]))[0].cupos_disponibles, 0);
  assert.equal(await regDb.inscripcion.count({ where: { id_actividad: activityId } }), 1);
  assert.equal(booking.id_actividad, activityId);
});

void test('Identidad devuelve la misma versión cuando se solicita el estado actual', async () => {
  const account = await user();
  const first = await change(account, 'activo');
  const again = await change(account, 'activo');
  assert.equal(again.version, first.version);
  assert.equal(again.cuenta_activa, true);
});

void test('Reputación inicializa saldo y aplica una corrección limitada al rango permitido', async () => {
  const account = await user();
  const headers = {
    Authorization: 'Bearer fixture-rep',
    'content-type': 'application/json',
  };
  const initialized = await fetch(`${process.env.REPUTATION_SERVICE_URL}/reputation/initialize`, {
    method: 'POST', headers, body: JSON.stringify({ id_usuario: account.id }),
  });
  assert.equal(initialized.status, 201);
  assert.equal(Number((await initialized.json()).estrellas), 5);

  const correctionKey = `manual:correction:${account.id}`;
  const corrected = await fetch(`${process.env.REPUTATION_SERVICE_URL}/reputation/corrections`, {
    method: 'POST', headers,
    body: JSON.stringify({
      id_usuario: account.id, evento_clave: correctionKey, tipo: 'correccion',
      puntos_delta: 5, estrellas_delta_tenths: 20, motivo: 'Ajuste sintético de prueba',
    }),
  });
  assert.equal(corrected.status, 201);
  assert.equal(Number((await corrected.json()).saldo.estrellas), 5);
  assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 1);
  assert.equal(await reputationDb.eventoOutbox.count({ where: { id_agregado: account.id } }), 1);

  const missing = await fetch(`${process.env.REPUTATION_SERVICE_URL}/reputation/${randomUUID()}`, {
    headers: { Authorization: 'Bearer fixture-rep' },
  });
  assert.equal(missing.status, 404);
});

void test('un evento de baja posterior al inicio se notifica sin aplicar penalización', async () => {
  const account = await user();
  const start = new Date(Date.now() + hour);
  const booking = await reserve(account, start);
  const occurredAt = new Date(start.getTime() + 1000);
  const eventKey = `registration:${booking.id_inscripcion}:cancelled:legacy-post-start`;
  await regDb.eventoOutbox.create({
    data: {
      evento_clave: eventKey,
      tipo_evento: 'RegistrationCancelled.v1',
      ocurrido_en: occurredAt,
      reintentar_en: new Date(Date.now() - 1000),
      id_agregado: booking.id_inscripcion,
      payload_json: {
        registrationId: booking.id_inscripcion,
        userId: account.id,
        activityId: booking.id_actividad,
        lateCancellation: true,
        activityStartsAt: start.toISOString(),
      },
    },
  });

  await drain(delivery);
  await drain(noticeWorker);
  const event = await regDb.eventoOutbox.findUniqueOrThrow({ where: { evento_clave: eventKey } });
  assert.equal(event.ultimo_error, 'CANCELACION_POST_INICIO_POR_ACORDAR');
  assert(event.publicado_en);
  assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 0);
  assert(await noticesDb.notificacion.findUnique({ where: { evento_clave: eventKey } }));
});

void test('una baja temprana se avisa y no crea ningún movimiento de reputación', async () => {
  const account = await user();
  const booking = await reserve(account, Date.now() + 25 * hour);
  const cancelled = await registration.cancel(account.id, booking.id_inscripcion);
  assert.equal(cancelled.penalizacion_pendiente, false);
  await drain(delivery);
  await drain(noticeWorker);
  assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 0);
  assert.equal(await noticesDb.notificacion.count({ where: { id_destinatario: account.id } }), 2);
});

void test('bloquea la cancelación al inicio y aplica la regla de 24 h antes del inicio', async (t) => {
  const account = await user();
  const now = Date.now() - 1000;
  let atCutoff, started;
  t.mock.timers.enable({ apis: ['Date'], now: now - 2 * hour });
  try {
    atCutoff = await reserve(account, now + 24 * hour);
    started = await reserve(account, now - hour);
    t.mock.timers.setTime(now);
    assert.equal((await registration.cancel(account.id, atCutoff.id_inscripcion)).penalizacion_pendiente, true);
    await assert.rejects(registration.cancel(account.id, started.id_inscripcion), { status: 409 });
  } finally { t.mock.timers.reset(); }
  await drain(delivery);
  const events = await regDb.eventoOutbox.findMany({
    where: { id_agregado: atCutoff.id_inscripcion, tipo_evento: 'RegistrationCancelled.v1' },
  });
  assert.equal(events[0].payload_json.lateCancellation, true);
  assert.equal(await regDb.eventoOutbox.count({ where: { id_agregado: started.id_inscripcion, tipo_evento: 'RegistrationCancelled.v1' } }), 0);
  assert.equal((await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: started.id_inscripcion } })).estado, 'activa');
  assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 1);
  await drain(noticeWorker);
});

void test('una persona suspendida puede cancelar antes del inicio sin penalización y liberar su cupo', async () => {
  const account = await user();
  const booking = await reserve(account, Date.now() + hour);
  await change(account, 'suspendido');
  const pending = await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: booking.id_inscripcion } });
  assert.equal(pending.estado, 'pendiente_suspension');

  const cancelled = await registration.cancel(account.id, booking.id_inscripcion, { motivo: 'No podré asistir' });
  assert.equal(cancelled.estado, 'cancelada_ciudadano');
  assert.equal(cancelled.penalizacion_pendiente, false);
  assert.equal((await registration.getAvailability([booking.id_actividad]))[0].cupos_disponibles, 1);
  await drain(delivery);
  await drain(noticeWorker);
  const event = await regDb.eventoOutbox.findFirstOrThrow({
    where: { id_agregado: booking.id_inscripcion, tipo_evento: 'RegistrationCancelled.v1' },
  });
  assert.equal(event.payload_json.lateCancellation, false);
  assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 0);
});

void test('una baja tardía recupera entregas, confirma −0,5 y no vuelve a descontar al reinscribirse', async () => {
  const account = await user();
  const booking = await reserve(account, Date.now() + hour);
  const cancelled = await registration.cancel(account.id, booking.id_inscripcion);
  assert.equal(cancelled.penalizacion_pendiente, true);
  let repDown = true, noticesDown = true, loseAcknowledgement = true;
  globalThis.fetch = async (url, options) => {
    const route = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (repDown && route.startsWith(process.env.REPUTATION_SERVICE_URL)) return Promise.resolve(new Response(null, { status: 503 }));
    if (noticesDown && route.startsWith(process.env.NOTIFICATIONS_SERVICE_URL)) return Promise.resolve(new Response(null, { status: 503 }));
    const response = await realFetch(url, options);
    if (loseAcknowledgement && route === process.env.REPUTATION_SERVICE_URL + '/reputation/movements' && response.ok) {
      loseAcknowledgement = false;
      await response.body?.cancel();
      return new Response(null, { status: 503 });
    }
    return response;
  };
  try {
    await drain(delivery);
    assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 0);
    assert.equal((await regDb.eventoOutbox.findFirstOrThrow({
      where: { id_agregado: booking.id_inscripcion, tipo_evento: 'RegistrationCancelled.v1' },
    })).ultimo_error, 'REPUTACION_O_IDENTIDAD_NO_DISPONIBLE');
    await drain(noticeWorker);
    assert.equal(await noticesDb.notificacion.count({ where: { id_destinatario: account.id } }), 0);
    repDown = false;
    await wait(2200);
    await Promise.all([drain(delivery), drain(delivery)]);
    assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 1);
    const lost = await regDb.eventoOutbox.findFirstOrThrow({
      where: { id_agregado: booking.id_inscripcion, tipo_evento: 'RegistrationCancelled.v1' },
    });
    assert.equal(lost.publicado_en, null);
    await wait(Math.max(0, lost.reintentar_en.getTime() - Date.now()) + 100);
    await Promise.all([drain(delivery), drain(delivery)]);
    const current = await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: booking.id_inscripcion } });
    assert.equal(current.penalizacion_pendiente, false);
    assert(current.id_movimiento_penalizacion);
    await api.get('/api/v1/auth/me').set(header(account)).expect(200).expect(({ body }) => {
      assert.equal(body.estrellas, 4.5);
      assert.equal(body.puntos, 0);
    });
    const mirrored = await apiDb.usuario.findUniqueOrThrow({ where: { id_usuario: account.id } });
    assert.equal(Number(mirrored.estrellas), 4.5);
    const reopened = await registration.create(account.id, booking.id_actividad);
    assert.equal(reopened.id_inscripcion, booking.id_inscripcion);
    await Promise.allSettled([
      registration.cancel(account.id, booking.id_inscripcion),
      registration.cancel(account.id, booking.id_inscripcion),
    ]).then((attempts) => assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1));
    await drain(delivery);
    const balance = await reputationDb.saldoReputacion.findUniqueOrThrow({ where: { id_usuario: account.id } });
    assert.equal(Number(balance.estrellas), 4.5);
    assert.equal(await reputationDb.movimientoReputacion.count({ where: { id_usuario: account.id } }), 1);
    noticesDown = false;
    const retry = await apiDb.eventoNotificacion.findFirstOrThrow({
      where: { id_destinatario: account.id, intentos: { gt: 0 } }, orderBy: { proximo_intento: 'desc' },
    });
    await wait(Math.max(0, retry.proximo_intento.getTime() - Date.now()) + 100);
    await Promise.all([drain(noticeWorker), drain(noticeWorker)]);
    assert.equal(await noticesDb.notificacion.count({ where: { id_destinatario: account.id } }), 4);
    const keys = await noticesDb.notificacion.findMany({ where: { id_destinatario: account.id }, select: { evento_clave: true } });
    assert.equal(new Set(keys.map((x) => x.evento_clave)).size, 4);
    assert.equal(await noticesDb.envioCorreo.count({ where: { evento_clave: { in: keys.map((x) => x.evento_clave) }, estado: 'pendiente' } }), 4);
  } finally { globalThis.fetch = realFetch; }
});

void test('dos suspensiones liberan dos ciclos de una misma inscripción sin penalización', async () => {
  const account = await user();
  const booking = await reserve(account, Date.now() + 20 * hour);
  for (let i = 0; i < 2; i++) {
    await change(account, 'suspendido');
    const cutoff = new Date(Date.now() + 24 * hour);
    const releases = await Promise.all([registration.processSuspensions(cutoff), registration.processSuspensions(cutoff)]);
    assert.equal(releases.reduce((total, count) => total + count, 0), 1);
    const current = await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: booking.id_inscripcion } });
    assert.equal(current.estado, 'cancelada_suspension');
    assert.equal(current.penalizacion_pendiente, false);
    await change(account, 'activo');
    if (i === 0) {
      const reopened = await registration.create(account.id, booking.id_actividad);
      assert.equal(reopened.id_inscripcion, booking.id_inscripcion);
    }
  }
  assert.equal(await regDb.eventoOutbox.count({
    where: { id_agregado: booking.id_inscripcion, tipo_evento: 'RegistrationReleasedForSuspension.v1' },
  }), 2);
});

void test('la reactivación previa al corte protege el cupo aunque llegue después; se rechaza la versión antigua', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: now - 4 * hour });
  let account, booking, suspended;
  try {
    account = await user();
    booking = await reserve(account, now + 23 * hour);
    t.mock.timers.setTime(now - 3 * hour);
    suspended = await change(account, 'suspendido');
    t.mock.timers.setTime(now - 2 * hour);
    await change(account, 'activo', false);
  } finally { t.mock.timers.reset(); }

  await registration.processSuspensions(new Date(now + 24 * hour));
  const pending = await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: booking.id_inscripcion } });
  assert.equal(pending.estado, 'pendiente_suspension');
  assert.equal((await registration.getAvailability([booking.id_actividad]))[0].cupos_disponibles, 0);
  await assert.rejects(registration.upsertEligibilityProjection(account.id, {
    ...suspended, version: suspended.version + 2,
  }), { status: 409 });
  await sync(account);
  await assert.rejects(registration.upsertEligibilityProjection(account.id, suspended), { status: 409 });
  const updated = await regDb.inscripcion.findUniqueOrThrow({ where: { id_inscripcion: booking.id_inscripcion } });
  assert.equal(updated.estado, 'activa');
  assert.equal((await registration.getAvailability([booking.id_actividad]))[0].cupos_disponibles, 0);
});
