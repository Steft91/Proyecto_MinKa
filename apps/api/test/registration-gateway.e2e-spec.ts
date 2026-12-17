import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { GoogleTokenVerifier } from '../src/modules/identity/google-token-verifier.js';
import { IdentityService } from '../src/modules/identity/identity.service.js';

describe('Gateway de consulta de inscripciones', () => {
  const userId = '06003614-90d6-456a-8c9f-d802e71ee0ec';
  const entry = {
    id_inscripcion: 'bf3b6c72-d6f5-43f9-84ae-7f00060adf33',
    id_usuario: userId,
    id_actividad: 'fb1665e1-0194-4fcd-981d-f8e1dae70777',
    estado: 'activa',
    inscrita_en: '2026-12-09T00:00:00.000Z',
    cancelada_en: null,
    penalizacion_pendiente: false,
  };
  let app: INestApplication;
  let upstreamStatus = 200;
  const seen: {
    path?: string;
    user?: string | string[];
    token?: string | string[];
  }[] = [];

  const upstream = createServer((req, res) => {
    seen.push({
      path: req.url,
      user: req.headers['x-minka-user-id'],
      token: req.headers['x-minka-internal-token'],
    });
    res.writeHead(upstreamStatus, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify([{ ...entry, motivo_cancelacion: 'campo interno' }]),
    );
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve),
    );
    const { port } = upstream.address() as AddressInfo;
    vi.stubEnv('REGISTRATION_SERVICE_URL', `http://127.0.0.1:${port}/api/v1`);
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'fixture-registration-token');

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(GoogleTokenVerifier)
      .useValue({ verify: async () => ({ sub: 'fixture' }) })
      .overrideProvider(IdentityService)
      .useValue({
        getSessionByGoogleSubject: async () => ({ id_usuario: userId }),
      })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('consulta con la identidad verificada y expone solo el resumen', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/registrations/me')
      .set('Authorization', 'Bearer fixture')
      .expect(200, [entry]);

    expect(seen.at(-1)).toEqual({
      path: '/api/v1/registrations/me',
      user: userId,
      token: 'fixture-registration-token',
    });
  });

  it('requiere autenticación antes de consultar al servicio', async () => {
    const calls = seen.length;
    await request(app.getHttpServer())
      .get('/api/v1/registrations/me')
      .expect(401);
    expect(seen).toHaveLength(calls);
  });

  it('reporta la indisponibilidad del servicio', async () => {
    upstreamStatus = 500;
    try {
      await request(app.getHttpServer())
        .get('/api/v1/registrations/me')
        .set('Authorization', 'Bearer fixture')
        .expect(503);
    } finally {
      upstreamStatus = 200;
    }
  });
});
