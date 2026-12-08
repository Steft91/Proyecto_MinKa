# identity-service

Servicio propietario de Google OAuth, perfil, roles y estado de cuenta. PostgreSQL y Prisma son independientes de `apps/api`; `puntos_proyeccion` y `estrellas_proyeccion` son lecturas, no el libro de reputación.

Configura `IDENTITY_DATABASE_URL`, `IDENTITY_SERVICE_TOKEN` y `GOOGLE_CLIENT_ID` en `.env`. Si el volumen PostgreSQL ya existía, crea `minka_identity` antes de migrar.

```bash
npm run db:identity:generate
npm run db:identity:migrate
npm run start:identity
```

Rutas: `GET /api/v1/health`, `GET /api/v1/auth/google/config`, `POST /api/v1/auth/google`, `GET /api/v1/auth/me`, `GET/PATCH /api/v1/profile/me`. Los endpoints internos requieren `x-minka-internal-token`; `GET /api/v1/internal/users/:id/eligibility` publica la proyección mínima para registration-service.

La sesión protegida verifica el ID token de Google en cada solicitud. El servicio no guarda tokens de Google ni contraseñas.
