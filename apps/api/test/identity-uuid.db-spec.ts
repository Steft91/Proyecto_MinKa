import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/configure-app.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { GoogleTokenVerifier } from '../src/modules/identity/google-token-verifier.js';
import { RegistrationGatewayModule } from '../src/modules/registration-gateway/registration-gateway.module.js';
import { RegistrationClient } from '../src/modules/registration-gateway/registration-client.js';

describe.skipIf(!process.env.S3_TEST_IDENTITY_URL)(
  'UUID compartido con Identidad real',
  () => {
    const prisma = createPrismaClient();
    const subjects: string[] = [];
    const url = process.env.S3_TEST_IDENTITY_URL;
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
      vi.stubEnv('IDENTITY_SERVICE_URL', url);
      const module = await Test.createTestingModule({
        imports: [RegistrationGatewayModule],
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
