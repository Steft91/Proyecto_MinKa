import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { UserEligibilityProjection } from '@minka/contracts';
import request from 'supertest';
import { configureApp } from '../src/configure-app.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { GoogleTokenVerifier } from '../src/modules/identity/google-token-verifier.js';
import { RegistrationGatewayModule } from '../src/modules/registration-gateway/registration-gateway.module.js';
import { RegistrationClient } from '../src/modules/registration-gateway/registration-client.js';
import { ActivityLifecycleModule } from '../src/modules/activity-lifecycle/activity-lifecycle.module.js';
import { AccountStateSyncService } from '../src/modules/identity/account-state-sync.service.js';

describe.skipIf(!process.env.S3_TEST_IDENTITY_URL)(
  'UUID compartido con Identidad real',
  () => {
    const prisma = createPrismaClient();
    const subjects: string[] = [];
    const url = process.env.S3_TEST_IDENTITY_URL;
    const registrationUrl = process.env.S3_TEST_ELIGIBILITY_REGISTRATION_URL;
    const proxyPort = Number(process.env.S3_TEST_ELIGIBILITY_PROXY_PORT);
    let proxy: Server | undefined;
    let rejectDelivery = false;
    const rejectedDeliveries = new Set<string>();
    const delivered = new Map<string, number>();
    let app: INestApplication;
    const registrations = vi.fn(async () => []);
    const subject = () => {
      const id = randomUUID();
      subjects.push(id);
      return id;
    };
    const claims = (sub: string) => ({
      sub,
      email: 'identity-fixture@example.invalid',
      email_verified: true,
    });
    const headers = () => ({
      'content-type': 'application/json',
      'x-minka-internal-token': process.env.IDENTITY_SERVICE_TOKEN ?? '',
    });
    const remote = (path: string, init?: RequestInit) =>
      fetch(`${url}/internal/users/google/${path}`, {
        ...init,
        headers: headers(),
      });
    const login = (token: string) =>
      request(app.getHttpServer())
        .post('/api/v1/auth/google')
        .send({ idToken: token });
    const profile = {
      nombres: 'Prueba',
      apellidos: 'Identidad',
      fecha_nacimiento: '2000-01-01T00:00:00.000Z',
      sector_residencia: 'Sector de prueba',
    };

    beforeAll(async () => {
      if (registrationUrl && proxyPort) {
        proxy = createServer(async (incoming, outgoing) => {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
            if (rejectDelivery) {
              rejectedDeliveries.add(incoming.url ?? '');
              outgoing.writeHead(503).end();
              return;
            }
            const body = Buffer.concat(chunks).toString('utf8');
            const path = incoming.url ?? '';
            const reply = await fetch(
              `${registrationUrl}${path.replace(/^\/api\/v1/, '')}`,
              {
                method: 'PUT',
                body,
                headers: {
                  'content-type': 'application/json',
                  'x-minka-internal-token': String(
                    incoming.headers['x-minka-internal-token'] ?? '',
                  ),
                },
              },
            );
            if (reply.ok)
              delivered.set(
                path,
                (JSON.parse(body) as UserEligibilityProjection).version,
              );
            outgoing
              .writeHead(reply.status, { 'content-type': 'application/json' })
              .end(await reply.text());
          } catch {
            outgoing.writeHead(503).end();
          }
        });
        await new Promise<void>((resolve, reject) => {
          proxy!.once('error', reject).listen(proxyPort, '127.0.0.1', resolve);
        });
      }
      vi.stubEnv('IDENTITY_SERVICE_URL', url);
      const module = await Test.createTestingModule({
        imports: [RegistrationGatewayModule, ActivityLifecycleModule],
      })
        .overrideProvider(GoogleTokenVerifier)
        .useValue({ verify: (token: string) => Promise.resolve(claims(token)) })
        .overrideProvider(RegistrationClient)
        .useValue({ request: registrations, enabled: () => false })
        .compile();
      app = module.createNestApplication();
      configureApp(app);
      await app.init();
    });

    afterAll(async () => {
      try {
        await prisma.$transaction(async (tx) => {
          const accounts = await tx.usuario.findMany({
            where: { google_subject: { in: subjects } },
          });
          const ids = accounts.map((row) => row.id_usuario);
          await tx.reasignacionActividad.deleteMany({ where: { id_solicitante: { in: ids } } });
          await tx.registroAuditoria.deleteMany({ where: { id_actor: { in: ids } } });
          await tx.inscripcion.deleteMany({
            where: { id_usuario: { in: ids } },
          });
          await tx.actividad.deleteMany({
            where: { id_organizador_actual: { in: ids } },
          });
          await tx.propuesta.deleteMany({
            where: { id_proponente: { in: ids } },
          });
          await tx.eventoNotificacion.deleteMany({
            where: { id_destinatario: { in: ids } },
          });
          await tx.usuarioRol.deleteMany({
            where: { id_usuario: { in: ids } },
          });
          await tx.usuario.deleteMany({ where: { id_usuario: { in: ids } } });
          await tx.persona.deleteMany({
            where: {
              id_persona: { in: accounts.map((row) => row.id_persona) },
            },
          });
        });
      } finally {
        if (proxy)
          await new Promise<void>((resolve) => proxy!.close(() => resolve()));
        await app?.close();
        await prisma.$disconnect();
        vi.unstubAllEnvs();
      }
    });

    it('crea un único UUID en inicios simultáneos y lo usa para sesión y perfil', async () => {
      const sub = subject();
      const [first, second, direct] = await Promise.all([
        login(sub).expect(201),
        login(sub).expect(201),
        remote('login', { method: 'POST', body: JSON.stringify(claims(sub)) }),
      ]);
      expect(direct.status).toBe(201);
      const id = first.body.id_usuario;
      expect(id).toMatch(
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
      );
      expect(second.body.id_usuario).toBe(id);
      expect(await direct.json()).toMatchObject({ sesion: { id_usuario: id } });
      expect(
        await prisma.usuario.count({ where: { google_subject: sub } }),
      ).toBe(1);
      const auth = { Authorization: `Bearer ${sub}` };
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set(auth)
        .expect(200)
        .expect(({ body }) => expect(body.id_usuario).toBe(id));
      await request(app.getHttpServer())
        .get('/api/v1/registrations/me')
        .set({ ...auth, 'x-minka-user-id': randomUUID() })
        .expect(200, []);
      expect(registrations).toHaveBeenCalledWith('registrations/me', 'GET', {
        userId: id,
      });
      await request(app.getHttpServer())
        .patch('/api/v1/profile/me')
        .set(auth)
        .send(profile)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            id_usuario: id,
            perfil_completo: true,
            mayor_edad: true,
          }),
        );
      expect(await (await remote(sub)).json()).toMatchObject({
        perfil: profile,
        sesion: { id_usuario: id },
      });
      expect(
        await prisma.usuario.findUnique({
          where: { id_usuario: id },
          include: { persona: true },
        }),
      ).toMatchObject({
        perfil_completo: true,
        persona: { sector_residencia: profile.sector_residencia },
      });
    });

    it('adopta el UUID histórico sin cambiar sus relaciones, reputación ni permisos', async () => {
      const sub = subject();
      const role = await prisma.rol.findUniqueOrThrow({
        where: { nombre: 'organizador' },
      });
      const local = await prisma.usuario.create({
        data: {
          google_subject: sub,
          correo: claims(sub).email,
          correo_verificado: true,
          perfil_completo: true,
          puntos: 17,
          estrellas: 4,
          persona: { create: profile },
          roles: { create: { id_rol: role.id_rol } },
        },
      });
      const id = local.id_usuario;
      const category = await prisma.categoriaActividad.findFirstOrThrow();
      const proposal = await prisma.propuesta.create({
        data: {
          id_proponente: id,
          id_categoria: category.id_categoria,
          titulo: 'Prueba UUID',
          descripcion: 'Prueba',
          finalidad_comunitaria: 'Prueba',
          direccion_lugar: 'Prueba',
          latitud_lugar: -0.28,
          longitud_lugar: -78.55,
          inicio_previsto: new Date(Date.now() + 86400000),
          fin_previsto: new Date(Date.now() + 90000000),
          cupo_maximo: 5,
        },
      });
      const activity = await prisma.actividad.create({
        data: {
          id_propuesta: proposal.id_propuesta,
          id_organizador_actual: id,
          version_publicada: 1,
          contenido_aprobado_json: {},
        },
      });
      const registration = await prisma.inscripcion.create({
        data: { id_usuario: id, id_actividad: activity.id_actividad },
      });
      const alert = await prisma.eventoNotificacion.create({
        data: {
          id_destinatario: id,
          evento_clave: `uuid-fixture:${id}`,
          payload_json: {},
        },
      });
      const result = await login(sub).expect(201);
      expect(result.body).toMatchObject({
        id_usuario: id,
        mayor_edad: true,
        roles: ['organizador'],
        puntos: 17,
        estrellas: 4,
      });
      expect(await (await remote(sub)).json()).toMatchObject({
        sesion: { id_usuario: id, perfil_completo: true },
        perfil: profile,
      });
      const preserved = await prisma.usuario.findUniqueOrThrow({
        where: { id_usuario: id },
        include: {
          propuestas: true,
          actividades: true,
          inscripciones: true,
          eventos_notificacion: true,
        },
      });
      expect(preserved.id_persona).toBe(local.id_persona);
      expect(preserved.propuestas).toMatchObject([
        { id_propuesta: proposal.id_propuesta },
      ]);
      expect(preserved.actividades).toMatchObject([
        { id_actividad: activity.id_actividad },
      ]);
      expect(preserved.inscripciones).toMatchObject([
        { id_inscripcion: registration.id_inscripcion },
      ]);
      expect(preserved.eventos_notificacion).toMatchObject([
        { id_evento: alert.id_evento },
      ]);
    });

    it('rechaza UUID divergentes y no modifica ninguna de las dos cuentas', async () => {
      const sub = subject();
      const direct = await remote('login', {
        method: 'POST',
        body: JSON.stringify(claims(sub)),
      });
      expect(direct.status).toBe(201);
      const official = await direct.json();
      const local = await prisma.usuario.create({
        data: {
          google_subject: sub,
          correo: claims(sub).email,
          correo_verificado: true,
          perfil_completo: false,
          persona: { create: {} },
        },
      });
      expect(official.sesion.id_usuario).not.toBe(local.id_usuario);
      await login(sub).expect(409);
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('authorization', `Bearer ${sub}`)
        .expect(409);
      expect(
        await prisma.usuario.count({
          where: { google_subject: sub, id_usuario: local.id_usuario },
        }),
      ).toBe(1);
      expect(await (await remote(sub)).json()).toEqual(official);
      expect((await fetch(`${url}/internal/users/google/${sub}`)).status).toBe(
        401,
      );
      expect(
        (
          await remote(`${sub}/profile/${local.id_usuario}`, {
            method: 'PATCH',
            body: JSON.stringify(profile),
          })
        ).status,
      ).toBe(409);
    });

    it('impide crear cuentas por fuera del gateway cuando está habilitado el modo integrado', async () => {
      const response = await fetch(`${url}/auth/google`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken: 'test-only' }),
      });
      expect(response.status).toBe(403);
    });

    it.skipIf(!registrationUrl || !proxyPort)(
      'entrega elegibilidad real, conserva el UUID y se recupera de un fallo temporal',
      async () => {
        const sub = subject();
        const legacy = await prisma.usuario.create({
          data: {
            google_subject: sub,
            correo: claims(sub).email,
            correo_verificado: true,
            perfil_completo: false,
            persona: { create: {} },
          },
        });
        const id = legacy.id_usuario;
        const path = `/internal/accounts/${id}/eligibility`;
        const deliveryPath = `/api/v1${path}`;
        const registrationHeaders = {
          'content-type': 'application/json',
          'x-minka-internal-token':
            process.env.REGISTRATION_SERVICE_TOKEN ?? '',
          'x-minka-user-id': id,
        };
        const registration = (target: string, method = 'GET', body?: object) =>
          fetch(`${registrationUrl}${target}`, {
            method,
            body: body ? JSON.stringify(body) : undefined,
            headers: registrationHeaders,
          });
        const official = async () => {
          const response = await fetch(
            `${url}/internal/users/${id}/eligibility`,
            { headers: headers() },
          );
          expect(response.status).toBe(200);
          return (await response.json()) as UserEligibilityProjection;
        };
        const auth = { Authorization: `Bearer ${sub}` };
        const activityId = randomUUID();
        const reserve = () =>
          registration(`/activities/${activityId}/registrations`, 'POST');
        const state = (estado: string, withPermission = true) =>
          fetch(`${url}/internal/users/${id}/state`, {
            method: 'PUT',
            body: JSON.stringify({ estado }),
            headers: {
              ...headers(),
              ...(withPermission
                ? {
                    'x-minka-state-token':
                      process.env.IDENTITY_STATE_TOKEN ?? '',
                  }
                : {}),
            },
          });
        const waitFor = (version: number) =>
          expect
            .poll(() => delivered.get(deliveryPath), { timeout: 8500 })
            .toBe(version);
        expect((await login(sub).expect(201)).body.id_usuario).toBe(id);
        const initial = await official();
        expect(initial).toMatchObject({
          cuenta_activa: true,
          perfil_completo: false,
          mayor_edad: false,
        });
        await waitFor(initial.version);
        expect((await reserve()).status).toBe(403);
        expect(
          (
            await registration(
              `/internal/activities/${activityId}/capacity`,
              'PUT',
              {
                titulo: 'Prueba elegibilidad',
                inicio: new Date(Date.now() + 3 * 86400000).toISOString(),
                cupo_maximo: 5,
                publicada: true,
                version: 1,
              },
            )
          ).status,
        ).toBe(200);
        rejectDelivery = true;
        try {
          await request(app.getHttpServer())
            .patch('/api/v1/profile/me')
            .set(auth)
            .send(profile)
            .expect(200);
          const updated = await official();
          expect(updated).toMatchObject({
            perfil_completo: true,
            mayor_edad: true,
            version: initial.version + 1,
          });
          expect((await reserve()).status).toBe(503);
          await expect
            .poll(() => rejectedDeliveries.has(deliveryPath), { timeout: 3000 })
            .toBe(true);
          expect(delivered.get(deliveryPath)).toBe(initial.version);
        } finally {
          rejectDelivery = false;
        }
        const active = await official();
        await waitFor(active.version);
        const reserved = await reserve();
        expect(reserved.status).toBe(201);
        const booking = await reserved.json();
        expect(booking).toMatchObject({
          id_usuario: id,
          estado: 'activa',
        });
        const duplicate = await registration(path, 'PUT', active);
        expect(duplicate.status).toBe(200);
        expect(await duplicate.json()).toMatchObject({
          ...active,
          id_usuario: id,
        });
        expect((await registration(path, 'PUT', initial)).status).toBe(409);
        expect(
          (await registration(path, 'PUT', { ...active, cuenta_activa: false }))
            .status,
        ).toBe(409);
        expect(
          (await fetch(`${registrationUrl}${path}`, { method: 'PUT' })).status,
        ).toBe(401);
        expect((await state('suspendido', false)).status).toBe(401);
        expect((await state('suspendido')).status).toBe(200);
        const suspended = await official();
        expect(suspended).toMatchObject({
          cuenta_activa: false,
          version: active.version + 1,
        });
        expect((await state('suspendido')).status).toBe(200);
        expect(await official()).toEqual(suspended);
        expect((await reserve()).status).toBe(403);
        expect(
          (
            await registration(
              `/registrations/${booking.id_inscripcion}`,
              'DELETE',
            )
          ).status,
        ).toBe(403);
        await request(app.getHttpServer())
          .get('/api/v1/auth/me')
          .set(auth)
          .expect(401);
        expect(
          await prisma.usuario.findUnique({ where: { id_usuario: id } }),
        ).toMatchObject({ estado: 'suspendido' });
        await waitFor(suspended.version);
        expect(
          await (await registration('/registrations/me')).json(),
        ).toMatchObject([{ estado: 'pendiente_suspension' }]);
        expect((await state('activo')).status).toBe(200);
        await waitFor(suspended.version + 1);
        expect(
          await (await registration('/registrations/me')).json(),
        ).toMatchObject([{ estado: 'activa' }]);
        await request(app.getHttpServer())
          .get('/api/v1/auth/me')
          .set(auth)
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({ id_usuario: id, estado: 'activo' }),
          );
      },
      25000,
    );

    it('HU08 usa la suspensión oficial sin sesión del organizador y conserva actividad, cupos y reservas', async () => {
      const createAccount = async () => {
        const token = subject();
        const authorization = `Bearer ${token}`;
        const created = await login(token).expect(201);
        await request(app.getHttpServer()).patch('/api/v1/profile/me').set({ authorization }).send(profile).expect(200);
        return { id: created.body.id_usuario as string, authorization };
      };
      const owner = await createAccount();
      const candidate = await createAccount();
      const admin = await createAccount();
      const role = await prisma.rol.findUniqueOrThrow({ where: { nombre: 'administrador' } });
      await prisma.usuarioRol.create({ data: { id_usuario: admin.id, id_rol: role.id_rol } });
      const category = await prisma.categoriaActividad.findFirstOrThrow();
      const proposal = await prisma.propuesta.create({ data: {
        id_proponente: owner.id, id_categoria: category.id_categoria, titulo: 'Prueba HU08',
        descripcion: 'Prueba', finalidad_comunitaria: 'Prueba', direccion_lugar: 'Prueba',
        latitud_lugar: -0.28, longitud_lugar: -78.55, inicio_previsto: new Date(Date.now() + 86400000),
        fin_previsto: new Date(Date.now() + 90000000), cupo_maximo: 5, estado: 'aprobada',
      } });
      const activity = await prisma.actividad.create({ data: {
        id_propuesta: proposal.id_propuesta, id_organizador_actual: owner.id,
        version_publicada: 1, contenido_aprobado_json: {},
      } });
      const booking = await prisma.inscripcion.create({ data: { id_usuario: admin.id, id_actividad: activity.id_actividad } });
      const panelPath = `/api/v1/admin/activities/${activity.id_actividad}/reassign`;
      await request(app.getHttpServer()).get(panelPath).set('authorization', admin.authorization).expect(200)
        .expect(({ body }) => expect(body.admite_solicitud).toBe(false));
      const response = await fetch(`${url}/internal/users/${owner.id}/state`, {
        method: 'PUT', body: JSON.stringify({ estado: 'suspendido' }),
        headers: { ...headers(), 'x-minka-state-token': process.env.IDENTITY_STATE_TOKEN ?? '' },
      });
      expect(response.status).toBe(200);
      expect(await prisma.usuario.findUnique({ where: { id_usuario: owner.id } })).toMatchObject({ estado: 'activo' });
      await request(app.getHttpServer()).get(panelPath).set('authorization', admin.authorization).expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ admite_solicitud: true, candidatos: expect.arrayContaining([expect.objectContaining({ id_usuario: candidate.id })]) }));
      const sync = app.get(AccountStateSyncService);
      for (let attempt = 0; attempt < 20; attempt++) {
        await sync.syncBatch();
        if ((await prisma.usuario.findUnique({ where: { id_usuario: owner.id } }))?.estado === 'suspendido') break;
      }
      expect(await prisma.usuario.findUnique({ where: { id_usuario: owner.id } })).toMatchObject({ estado: 'suspendido' });
      const created = await request(app.getHttpServer()).post(panelPath).set('authorization', admin.authorization)
        .send({ id_candidato: candidate.id, motivo: 'El organizador está suspendido.' }).expect(201);
      const id = created.body.id_reasignacion;
      const execute = () => request(app.getHttpServer()).post(`/api/v1/admin/reassignments/${id}/execute`)
        .set('authorization', admin.authorization);
      await execute().expect(409);
      await request(app.getHttpServer()).post(`/api/v1/reassignments/${id}/respond`)
        .set('authorization', candidate.authorization).send({ decision: 'aceptar' }).expect(201);
      await execute().expect(201).expect(({ body }) => expect(body.estado).toBe('aplicada'));
      expect(await prisma.actividad.findUnique({ where: { id_actividad: activity.id_actividad }, include: { propuesta: true } }))
        .toMatchObject({ id_organizador_actual: candidate.id, version_publicada: 1, propuesta: { id_propuesta: proposal.id_propuesta, cupo_maximo: 5 } });
      expect(await prisma.inscripcion.findUnique({ where: { id_inscripcion: booking.id_inscripcion } })).toEqual(booking);
    }, 25000);

    it('conserva la suspensión histórica al adoptar el UUID', async () => {
      const sub = subject();
      const local = await prisma.usuario.create({
        data: {
          google_subject: sub,
          correo: claims(sub).email,
          correo_verificado: true,
          perfil_completo: false,
          estado: 'suspendido',
          persona: { create: {} },
        },
      });
      await login(sub).expect(401);
      expect((await remote(sub)).status).toBe(401);
      const eligibility = await fetch(
        `${url}/internal/users/${local.id_usuario}/eligibility`,
        { headers: headers() },
      );
      expect(eligibility.status).toBe(200);
      expect(await eligibility.json()).toMatchObject({ cuenta_activa: false });
    });
  },
);
