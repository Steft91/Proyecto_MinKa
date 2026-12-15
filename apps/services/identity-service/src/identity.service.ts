import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type {
  CuentaIdentidad,
  CuentaPreexistente,
  EstadoUsuario,
  SesionActual,
  UserEligibilityProjection,
} from "@minka/contracts";
import { PrismaService } from "./database/prisma.service.js";
import { Prisma } from "./generated/prisma/client.js";
import type { GoogleClaims } from "./google-token-verifier.js";
import type { CompleteProfileDto } from "./dto.js";

type EligibilityUser = {
  estado_desde: Date;
  id_usuario: string;
  estado: EstadoUsuario;
  perfil_completo: boolean;
  version: number;
  persona: { fecha_nacimiento: Date | null };
};

@Injectable()
export class IdentityService {
  constructor(private readonly prisma: PrismaService) {}

  async login(
    claims: GoogleClaims,
    legacy?: CuentaPreexistente,
  ): Promise<SesionActual> {
    const user = await this.prisma.client
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${claims.sub}, 0))`;
        if (legacy) {
          const matches = await tx.usuario.findMany({
            where: {
              OR: [
                { google_subject: claims.sub },
                { id_usuario: legacy.id_usuario },
              ],
            },
          });
          if (
            matches.some(
              (account) =>
                account.id_usuario !== legacy.id_usuario ||
                account.google_subject !== claims.sub,
            )
          ) {
            throw new ConflictException(
              "El UUID histórico no coincide con la cuenta de Identidad.",
            );
          }
        }
        await tx.rol.createMany({
          data: [{ nombre: "ciudadano" }],
          skipDuplicates: true,
        });
        const citizen = await tx.rol.findUniqueOrThrow({
          where: { nombre: "ciudadano" },
        });
        const account = await tx.usuario.upsert({
          where: { google_subject: claims.sub },
          create: {
            ...(legacy
              ? {
                  id_usuario: legacy.id_usuario,
                  perfil_completo: legacy.perfil_completo,
                  estado: legacy.estado,
                }
              : {}),
            google_subject: claims.sub,
            correo: claims.email,
            correo_verificado: claims.email_verified,
            persona: {
              create: {
                nombres: legacy
                  ? legacy.perfil.nombres
                  : (claims.given_name ?? claims.name),
                apellidos: legacy
                  ? legacy.perfil.apellidos
                  : claims.family_name,
                fecha_nacimiento: legacy?.perfil.fecha_nacimiento,
                sector_residencia: legacy?.perfil.sector_residencia,
              },
            },
          },
          update: {
            correo: claims.email,
            correo_verificado: claims.email_verified,
          },
        });
        await tx.usuarioRol.upsert({
          where: {
            id_usuario_id_rol: {
              id_usuario: account.id_usuario,
              id_rol: citizen.id_rol,
            },
          },
          update: {},
          create: { id_usuario: account.id_usuario, id_rol: citizen.id_rol },
        });
        const user = await tx.usuario.findUniqueOrThrow({
          where: { id_usuario: account.id_usuario },
          include: { persona: true, roles: { include: { rol: true } } },
        });
        await this.queueEligibility(tx, user);
        return user;
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          throw new ConflictException(
            "El UUID o la cuenta de Google ya están vinculados.",
          );
        }
        throw error;
      });
    if (user.estado !== "activo")
      throw new UnauthorizedException("La cuenta no está activa.");
    return this.toSession(user);
  }

  async byGoogleSubject(subject: string): Promise<SesionActual> {
    return (await this.accountByGoogleSubject(subject)).sesion;
  }

  async accountByGoogleSubject(
    subject: string,
    includeInactive = false,
  ): Promise<CuentaIdentidad> {
    const user = await this.prisma.client.usuario.findUnique({
      where: { google_subject: subject },
      include: { persona: true, roles: { include: { rol: true } } },
    });
    if (!user)
      throw new NotFoundException(
        "La cuenta de Google aún no está registrada.",
      );
    if (user.estado !== "activo" && !includeInactive)
      throw new UnauthorizedException("La cuenta no está activa.");
    const { nombres, apellidos, fecha_nacimiento, sector_residencia } =
      user.persona;
    return {
      google_subject: user.google_subject,
      version_reputacion: user.version_reputacion,
      sesion: this.toSession(user),
      perfil: {
        nombres,
        apellidos,
        fecha_nacimiento: fecha_nacimiento?.toISOString() ?? null,
        sector_residencia,
      },
    };
  }

  async complete(
    userId: string,
    input: CompleteProfileDto,
  ): Promise<SesionActual> {
    const birth = new Date(input.fecha_nacimiento);
    const today = new Date();
    const cutoff = new Date(
      Date.UTC(
        today.getUTCFullYear() - 18,
        today.getUTCMonth(),
        today.getUTCDate(),
      ),
    );
    if (birth > cutoff)
      throw new ForbiddenException("La persona debe tener al menos 18 años.");
    const user = await this.prisma.client.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ estado: EstadoUsuario }[]>`
        SELECT estado FROM usuario WHERE id_usuario = ${userId}::uuid FOR UPDATE`;
      if (current?.estado !== "activo")
        throw new UnauthorizedException("La cuenta no está activa.");
      const saved = await tx.usuario.update({
        where: { id_usuario: userId },
        data: {
          perfil_completo: true,
          version: { increment: 1 },
          persona: {
            update: {
              nombres: input.nombres.trim(),
              apellidos: input.apellidos.trim(),
              fecha_nacimiento: birth,
              sector_residencia: input.sector_residencia.trim(),
            },
          },
        },
        include: { persona: true, roles: { include: { rol: true } } },
      });
      await this.queueEligibility(tx, saved);
      return saved;
    });
    return this.toSession(user);
  }

  async setState(
    userId: string,
    estado: EstadoUsuario,
  ): Promise<UserEligibilityProjection> {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${userId}::uuid FOR UPDATE`;
      const current = await this.findEligibilityUser(tx, userId);
      if (current.estado === estado) return this.toEligibility(current);
      const saved = await tx.usuario.update({
        where: { id_usuario: userId },
        data: { estado, estado_desde: new Date(), version: { increment: 1 } },
        include: { persona: true },
      });
      await this.queueEligibility(tx, saved);
      return this.toEligibility(saved);
    });
  }

  async eligibility(userId: string) {
    const user = await this.findEligibilityUser(this.prisma.client, userId);
    return {
      ...this.toEligibility(user), estado_desde: user.estado_desde.toISOString(),
      reputacion: user.version_reputacion > 0 ? {
        puntos: user.puntos_proyeccion, estrellas: user.estrellas_proyeccion.toNumber(), version: user.version_reputacion,
      } : undefined,
    };
  }

  async stateAt(userId: string, at: Date): Promise<{ cuenta_activa: boolean }> {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${userId}::uuid FOR SHARE`;
      const item = await tx.entregaElegibilidad.findFirst({
        where: { id_usuario: userId, estado_desde: { lte: at } },
        orderBy: { version: "desc" },
      });
      if (!item) throw new NotFoundException("No hay estado histórico verificable para esa fecha.");
      return { cuenta_activa: item.cuenta_activa };
    });
  }

  async projectReputation(userId: string, saldo: { puntos: number; estrellas: number; version: number }) {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${userId}::uuid FOR UPDATE`;
      const current = await this.findEligibilityUser(tx, userId);
      if (saldo.version <= current.version_reputacion) return { version: current.version_reputacion };
      const suspend = saldo.estrellas === 0 && current.estado === "activo";
      const saved = await tx.usuario.update({
        where: { id_usuario: userId },
        data: {
          puntos_proyeccion: saldo.puntos, estrellas_proyeccion: saldo.estrellas, version_reputacion: saldo.version,
          ...(suspend ? { estado: "suspendido", estado_desde: new Date(), version: { increment: 1 } } : {}),
        },
        include: { persona: true },
      });
      if (suspend) await this.queueEligibility(tx, saved);
      return { version: saved.version_reputacion };
    });
  }

  private async findEligibilityUser(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const user = await tx.usuario.findUnique({
      where: { id_usuario: userId },
      include: { persona: true },
    });
    if (!user) throw new NotFoundException("Usuario no encontrado.");
    return user;
  }

  private async queueEligibility(
    tx: Prisma.TransactionClient,
    user: EligibilityUser,
  ) {
    await tx.entregaElegibilidad.createMany({
      data: { id_usuario: user.id_usuario, ...this.toEligibility(user), estado_desde: user.estado_desde },
      skipDuplicates: true,
    });
  }

  private toEligibility(user: EligibilityUser): UserEligibilityProjection {
    return {
      cuenta_activa: user.estado === "activo",
      perfil_completo: user.perfil_completo,
      mayor_edad: this.isAdult(user.persona.fecha_nacimiento),
      version: user.version,
    };
  }

  private isAdult(birth: Date | null): boolean {
    if (!birth) return false;
    const now = new Date();
    return (
      birth <=
      new Date(
        Date.UTC(
          now.getUTCFullYear() - 18,
          now.getUTCMonth(),
          now.getUTCDate(),
        ),
      )
    );
  }

  private toSession(user: {
    id_usuario: string;
    correo: string;
    correo_verificado: boolean;
    perfil_completo: boolean;
    estado: "activo" | "suspendido";
    puntos_proyeccion: number;
    estrellas_proyeccion: { toNumber(): number };
    persona: { fecha_nacimiento: Date | null };
    roles: Array<{ rol: { nombre: string } }>;
  }): SesionActual {
    return {
      id_usuario: user.id_usuario,
      correo: user.correo,
      correo_verificado: user.correo_verificado,
      perfil_completo: user.perfil_completo,
      mayor_edad: this.isAdult(user.persona.fecha_nacimiento),
      estado: user.estado,
      roles: user.roles.map(
        ({ rol }) => rol.nombre as SesionActual["roles"][number],
      ),
      puntos: user.puntos_proyeccion,
      estrellas: user.estrellas_proyeccion.toNumber(),
    };
  }
}
