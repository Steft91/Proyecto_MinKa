import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UnauthorizedException } from '@nestjs/common';
import { IdentityService } from '../dist/identity.service.js';

const adultBirthDate = new Date('1990-04-12T00:00:00.000Z');

function account(overrides = {}) {
  return {
    id_usuario: 'd32d80ed-5688-49cf-adcb-19933594e8c5',
    google_subject: 'google-subject-fixture',
    correo: 'ciudadano@example.invalid',
    correo_verificado: true,
    perfil_completo: true,
    estado: 'activo',
    version: 1,
    estado_desde: new Date('2026-12-01T00:00:00.000Z'),
    puntos_proyeccion: 12,
    estrellas_proyeccion: { toNumber: () => 4.5 },
    persona: {
      nombres: 'Ada',
      apellidos: 'Lovelace',
      fecha_nacimiento: adultBirthDate,
      sector_residencia: 'La Mena 2',
    },
    roles: [{ rol: { nombre: 'ciudadano' } }],
    ...overrides,
  };
}

test('Identidad: devuelve perfil y sesión desde la cuenta de Google', async () => {
  // ARRANGE
  const user = account();
  const prisma = { client: { usuario: { findUnique: async () => user } } };
  const service = new IdentityService(prisma);

  // ACT
  const result = await service.accountByGoogleSubject('google-subject-fixture');

  // ASSERT
  assert.equal(result.google_subject, 'google-subject-fixture');
  assert.equal(result.sesion.id_usuario, user.id_usuario);
  assert.equal(result.sesion.correo, 'ciudadano@example.invalid');
  assert.equal(result.sesion.mayor_edad, true);
  assert.deepEqual(result.sesion.roles, ['ciudadano']);
  assert.deepEqual(result.perfil, {
    nombres: 'Ada',
    apellidos: 'Lovelace',
    fecha_nacimiento: adultBirthDate.toISOString(),
    sector_residencia: 'La Mena 2',
  });
});

test('Identidad: no permite consultar una cuenta suspendida por el flujo normal', async () => {
  // ARRANGE
  const prisma = {
    client: {
      usuario: { findUnique: async () => account({ estado: 'suspendido' }) },
    },
  };
  const service = new IdentityService(prisma);

  // ACT + ASSERT
  await assert.rejects(
    service.accountByGoogleSubject('google-subject-fixture'),
    (error) => error instanceof UnauthorizedException,
  );
});

test('Identidad: inicia sesión, asigna el rol ciudadano y encola elegibilidad', async () => {
  // ARRANGE
  const user = account();
  const calls = [];
  const tx = {
    $executeRaw: async () => undefined,
    rol: {
      createMany: async (args) => calls.push(['create-role', args]),
      findUniqueOrThrow: async () => ({ id_rol: 'role-citizen', nombre: 'ciudadano' }),
    },
    usuario: {
      upsert: async (args) => { calls.push(['upsert-user', args]); return user; },
      findUniqueOrThrow: async () => user,
    },
    usuarioRol: { upsert: async (args) => calls.push(['assign-role', args]) },
    entregaElegibilidad: { createMany: async (args) => calls.push(['eligibility', args]) },
  };
  const service = new IdentityService({ client: { $transaction: async (callback) => callback(tx) } });

  // ACT
  const session = await service.login({
    sub: 'google-subject-fixture',
    email: 'ciudadano@example.invalid',
    email_verified: true,
    given_name: 'Ada',
    family_name: 'Lovelace',
  });

  // ASSERT
  assert.equal(session.id_usuario, user.id_usuario);
  assert.deepEqual(session.roles, ['ciudadano']);
  assert.ok(calls.some(([name]) => name === 'assign-role'));
  const eligibility = calls.find(([name]) => name === 'eligibility')[1];
  assert.equal(eligibility.data.version, 1);
  assert.equal(eligibility.data.cuenta_activa, true);
});
