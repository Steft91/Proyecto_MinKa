import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException } from '@nestjs/common';
import { ReputationService } from '../dist/reputation.service.js';

const userId = 'd32d80ed-5688-49cf-adcb-19933594e8c5';

test('Reputación: rechaza una penalización tardía distinta a −0,5 estrellas', async () => {
  // ARRANGE
  const service = new ReputationService({ client: {} });
  const movement = {
    id_usuario: userId,
    evento_clave: `registration:${userId}:late-cancellation`,
    tipo: 'cancelacion_tardia',
    puntos_delta: 0,
    estrellas_delta_tenths: -4,
  };

  // ACT + ASSERT
  await assert.rejects(
    service.apply(movement),
    (error) => error instanceof ConflictException && error.message.includes('-0.5'),
  );
});

test('Reputación: la asistencia sin actividad solo descuenta 2 puntos y no estrellas', async () => {
  // ARRANGE
  const service = new ReputationService({ client: {} });

  // ACT + ASSERT
  await assert.rejects(
    service.apply({
      id_usuario: userId,
      evento_clave: `attendance:${userId}:no-activity`,
      tipo: 'asistencia_sin_actividad',
      puntos_delta: -1,
      estrellas_delta_tenths: 0,
    }),
    (error) => error instanceof ConflictException && error.message.includes('-2 puntos'),
  );
});

test('Reputación: reintentar la misma clave devuelve el movimiento sin duplicarlo', async () => {
  // ARRANGE
  const prior = { id_usuario: userId, tipo: 'cancelacion_tardia', id_movimiento: 'movement-1' };
  let transactionCalls = 0;
  const tx = { movimientoReputacion: { findUnique: async () => prior } };
  const prisma = {
    client: {
      $transaction: async (callback) => { transactionCalls++; return callback(tx); },
    },
  };
  const service = new ReputationService(prisma);
  const movement = {
    id_usuario: userId,
    evento_clave: `registration:${userId}:late-cancellation`,
    tipo: 'cancelacion_tardia',
    puntos_delta: 0,
    estrellas_delta_tenths: -5,
  };

  // ACT
  const result = await service.apply(movement);

  // ASSERT
  assert.equal(result.duplicado, true);
  assert.equal(result.movimiento, prior);
  assert.equal(transactionCalls, 1);
});

test('Reputación: impide reutilizar una clave para otro usuario', async () => {
  // ARRANGE
  const prior = { id_usuario: 'otro-usuario', tipo: 'cancelacion_tardia', id_movimiento: 'movement-2' };
  const service = new ReputationService({
    client: { $transaction: async (callback) => callback({ movimientoReputacion: { findUnique: async () => prior } }) },
  });

  // ACT + ASSERT
  await assert.rejects(
    service.apply({
      id_usuario: userId,
      evento_clave: `registration:${userId}:late-cancellation`,
      tipo: 'cancelacion_tardia',
      puntos_delta: 0,
      estrellas_delta_tenths: -5,
    }),
    (error) => error instanceof ConflictException,
  );
});

test('Reputación: aplica una participación y registra saldo, movimiento y evento', async () => {
  // ARRANGE
  const savedBalance = { id_usuario: userId, puntos: 10, estrellas: 5, version: 2 };
  let movementData;
  let eventData;
  const tx = {
    movimientoReputacion: { findUnique: async () => null, create: async (args) => { movementData = args.data; return args.data; } },
    $executeRaw: async () => undefined,
    $queryRaw: async () => [{ puntos: 0, estrellas: 5 }],
    saldoReputacion: { update: async () => savedBalance },
    eventoOutbox: { create: async (args) => { eventData = args.data; } },
  };
  const service = new ReputationService({ client: { $transaction: async (callback) => callback(tx) } });

  // ACT
  const result = await service.apply({
    id_usuario: userId,
    evento_clave: 'activity:activity-1:participation:user-1',
    tipo: 'participacion',
    puntos_delta: 10,
    estrellas_delta_tenths: 5,
  });

  // ASSERT
  assert.equal(result.duplicado, false);
  assert.equal(result.saldo, savedBalance);
  assert.equal(movementData.puntos_despues, 10);
  assert.equal(movementData.estrellas_despues.toNumber(), 5);
  assert.equal(eventData.tipo, 'ReputationUpdated.v1');
});

test('Reputación: aplica −2 puntos por asistir sin actividad y conserva estrellas', async () => {
  // ARRANGE
  const savedBalance = { id_usuario: userId, puntos: 8, estrellas: 5, version: 2 };
  let balanceInput;
  let movementData;
  const tx = {
    movimientoReputacion: { findUnique: async () => null, create: async ({ data }) => { movementData = data; return data; } },
    $executeRaw: async () => undefined,
    $queryRaw: async () => [{ puntos: 10, estrellas: 5 }],
    saldoReputacion: { update: async ({ data }) => { balanceInput = data; return savedBalance; } },
    eventoOutbox: { create: async () => undefined },
  };
  const service = new ReputationService({ client: { $transaction: async (callback) => callback(tx) } });

  // ACT
  const result = await service.apply({
    id_usuario: userId,
    evento_clave: `attendance:${userId}:no-activity`,
    tipo: 'asistencia_sin_actividad',
    puntos_delta: -2,
    estrellas_delta_tenths: 0,
  });

  // ASSERT
  assert.equal(result.saldo, savedBalance);
  assert.equal(balanceInput.puntos, 8);
  assert.equal(balanceInput.estrellas.toNumber(), 5);
  assert.equal(movementData.puntos_delta, -2);
  assert.equal(movementData.estrellas_delta.toNumber(), 0);
});
