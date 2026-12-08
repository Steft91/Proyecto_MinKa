CREATE TYPE "estado_usuario" AS ENUM ('activo', 'suspendido');
CREATE TABLE "persona" (
  "id_persona" UUID NOT NULL,
  "nombres" VARCHAR(120),
  "apellidos" VARCHAR(120),
  "fecha_nacimiento" DATE,
  "sector_residencia" VARCHAR(120),
  "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "persona_pkey" PRIMARY KEY ("id_persona")
);
CREATE TABLE "usuario" (
  "id_usuario" UUID NOT NULL,
  "id_persona" UUID NOT NULL,
  "google_subject" VARCHAR(255) NOT NULL,
  "correo" VARCHAR(255) NOT NULL,
  "correo_verificado" BOOLEAN NOT NULL,
  "perfil_completo" BOOLEAN NOT NULL DEFAULT false,
  "estado" "estado_usuario" NOT NULL DEFAULT 'activo',
  "puntos_proyeccion" INTEGER NOT NULL DEFAULT 0,
  "estrellas_proyeccion" DECIMAL(3,1) NOT NULL DEFAULT 5,
  "version" INTEGER NOT NULL DEFAULT 1,
  "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "usuario_pkey" PRIMARY KEY ("id_usuario"),
  CONSTRAINT "usuario_id_persona_fkey" FOREIGN KEY ("id_persona") REFERENCES "persona"("id_persona") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "rol" (
  "id_rol" UUID NOT NULL,
  "nombre" VARCHAR(40) NOT NULL,
  "descripcion" TEXT,
  CONSTRAINT "rol_pkey" PRIMARY KEY ("id_rol")
);
CREATE TABLE "usuario_rol" (
  "id_usuario_rol" UUID NOT NULL,
  "id_usuario" UUID NOT NULL,
  "id_rol" UUID NOT NULL,
  "asignado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usuario_rol_pkey" PRIMARY KEY ("id_usuario_rol"),
  CONSTRAINT "usuario_rol_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "usuario_rol_id_rol_fkey" FOREIGN KEY ("id_rol") REFERENCES "rol"("id_rol") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "usuario_id_persona_key" ON "usuario"("id_persona");
CREATE UNIQUE INDEX "usuario_google_subject_key" ON "usuario"("google_subject");
CREATE UNIQUE INDEX "rol_nombre_key" ON "rol"("nombre");
CREATE UNIQUE INDEX "usuario_rol_id_usuario_id_rol_key" ON "usuario_rol"("id_usuario", "id_rol");
CREATE INDEX "usuario_rol_id_rol_idx" ON "usuario_rol"("id_rol");
