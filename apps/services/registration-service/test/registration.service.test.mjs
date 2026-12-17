import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException } from '@nestjs/common';
import { RegistrationService, withinLateCancellationWindow } from '../dist/registration.service.js';

test('Inscripciones: clasifica el límite de 24 horas', () => {
  // ARRANGE
  const now = new Date('2026-12-16T12:00:00.000Z');

  // ACT
  const moreThan24h = withinLateCancellationWindow(new Date(now.getTime() + 24 * 60 * 60 * 1000 + 1), now);
  const exactly24h = withinLateCancellationWindow(new Date(now.getTime() + 24 * 60 * 60 * 1000), now);
  const lessThan24h = withinLateCancellationWindow(new Date(now.getTime() + 60 * 60 * 1000), now);

  // ASSERT
  assert.equal(moreThan24h, false);
  assert.equal(exactly24h, true);
  assert.equal(lessThan24h, true);
});

test('Inscripciones: calcula disponibilidad y nunca devuelve cupos negativos', async () => {
  // ARRANGE
  let query;
  const rows = [
    { id_actividad: 'actividad-a', cupo_maximo: 5, _count: { inscripciones: 2 } },
    { id_actividad: 'actividad-b', cupo_maximo: 1, _count: { inscripciones: 3 } },
  ];
  const service = new RegistrationService({
    client: { proyeccionActividad: { findMany: async (args) => { query = args; return rows; } } },
  });

  // ACT
  const result = await service.getAvailability(['actividad-a', 'actividad-b']);

  // ASSERT
  assert.deepEqual(query.where.id_actividad.in, ['actividad-a', 'actividad-b']);
  assert.deepEqual(result, [
    { id_actividad: 'actividad-a', cupos_disponibles: 3 },
    { id_actividad: 'actividad-b', cupos_disponibles: 0 },
  ]);
});

test('Inscripciones: crea una reserva elegible y publica el evento de salida', async (t) => {
  // ARRANGE
  const previousIdentityUrl = process.env.IDENTITY_SERVICE_URL;
  delete process.env.IDENTITY_SERVICE_URL;
  t.after(() => {
    if (previousIdentityUrl === undefined) delete process.env.IDENTITY_SERVICE_URL;
    else process.env.IDENTITY_SERVICE_URL = previousIdentityUrl;
  });
  const userId = 'user-3';
  const activityId = 'activity-3';
  const activity = {
    id_actividad: activityId,
    titulo: 'Limpieza barrial',
    inicio: new Date(Date.now() + 24 * 60 * 60 * 1000),
    cupo_maximo: 10,
    publicada: true,
  };
  let createdData;
  let eventData;
  const tx = {
    $queryRaw: async () => [],
    proyeccionElegibilidad: { findUnique: async () => ({ cuenta_activa: true, perfil_completo: true, mayor_edad: true, version: 1 }) },
    proyeccionActividad: { findUnique: async () => activity },
    inscripcion: {
      findUnique: async () => null,
      count: async () => 2,
      create: async (args) => { createdData = args.data; return { id_inscripcion: 'registration-3', ...args.data }; },
    },
    eventoOutbox: { create: async (args) => { eventData = args.data; } },
  };
  const service = new RegistrationService({ client: { $transaction: async (callback) => callback(tx) } });

  // ACT
  const result = await service.create(userId, activityId);

  // ASSERT
  assert.equal(result.id_inscripcion, 'registration-3');
  assert.deepEqual(createdData, { id_usuario: userId, id_actividad: activityId });
  assert.equal(eventData.tipo_evento, 'RegistrationCreated.v1');
  assert.equal(eventData.payload_json.registrationId, 'registration-3');
});

test('Inscripciones: rechaza la cancelación cuando la actividad ya inició', async (t) => {
  // ARRANGE
  const previousIdentityUrl = process.env.IDENTITY_SERVICE_URL;
  delete process.env.IDENTITY_SERVICE_URL;
  t.after(() => {
    if (previousIdentityUrl === undefined) delete process.env.IDENTITY_SERVICE_URL;
    else process.env.IDENTITY_SERVICE_URL = previousIdentityUrl;
  });
  let updateCalled = false;
  const registration = {
    id_inscripcion: 'reg-1', id_usuario: 'user-1', id_actividad: 'activity-1',
    estado: 'activa', penalizacion_confirmada_en: null,
    actividad: { inicio: new Date(Date.now() - 60_000) },
  };
  const tx = {
    $queryRaw: async () => [],
    inscripcion: {
      findUnique: async () => registration,
      update: async () => { updateCalled = true; return registration; },
    },
  };
  const prisma = {
    client: {
      inscripcion: { findUnique: async () => ({ estado: 'activa', id_usuario: 'user-1' }) },
      $transaction: async (callback) => callback(tx),
    },
  };
  const service = new RegistrationService(prisma);

  // ACT + ASSERT
  await assert.rejects(
    service.cancel('user-1', 'reg-1'),
    (error) => error instanceof ConflictException && error.getResponse().codigo === 'CANCELACION_CERRADA',
  );
  assert.equal(updateCalled, false);
});

test('Inscripciones: una cancelación pendiente por suspensión no genera penalización', async (t) => {
  // ARRANGE
  const previousIdentityUrl = process.env.IDENTITY_SERVICE_URL;
  delete process.env.IDENTITY_SERVICE_URL;
  t.after(() => {
    if (previousIdentityUrl === undefined) delete process.env.IDENTITY_SERVICE_URL;
    else process.env.IDENTITY_SERVICE_URL = previousIdentityUrl;
  });
  let updateArgs;
  let eventArgs;
  const registration = {
    id_inscripcion: 'reg-2', id_usuario: 'user-2', id_actividad: 'activity-2',
    estado: 'pendiente_suspension', penalizacion_confirmada_en: null,
    actividad: { inicio: new Date(Date.now() + 60 * 60 * 1000) },
  };
  const tx = {
    $queryRaw: async () => [],
    inscripcion: {
      findUnique: async () => registration,
      update: async (args) => { updateArgs = args; return { ...registration, estado: 'cancelada_ciudadano' }; },
    },
    eventoOutbox: { create: async (args) => { eventArgs = args; } },
  };
  const prisma = {
    client: {
      inscripcion: { findUnique: async () => ({ estado: 'pendiente_suspension', id_usuario: 'user-2' }) },
      $transaction: async (callback) => callback(tx),
    },
  };
  const service = new RegistrationService(prisma);

  // ACT
  const result = await service.cancel('user-2', 'reg-2', { motivo: 'No podré asistir' });

  // ASSERT
  assert.equal(result.estado, 'cancelada_ciudadano');
  assert.equal(updateArgs.data.penalizacion_pendiente, false);
  assert.equal(eventArgs.data.payload_json.lateCancellation, false);
});

test('Inscripciones: asistencia solo consulta participantes con inscripción activa', async () => {
  // ARRANGE
  let query;
  const rows = [{ id_inscripcion: 'registration-active', id_usuario: 'user-active', estado: 'activa' }];
  const service = new RegistrationService({
    client: { inscripcion: { findMany: async (args) => { query = args; return rows; } } },
  });

  // ACT
  const result = await service.getAttendanceRoster('activity-1');

  // ASSERT
  assert.deepEqual(query.where, { id_actividad: 'activity-1', estado: 'activa' });
  assert.deepEqual(result, rows);
});
