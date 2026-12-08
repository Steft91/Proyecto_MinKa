import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { SesionActual } from "@minka/contracts";
import { PrismaService } from "./database/prisma.service.js";
import type { GoogleClaims } from "./google-token-verifier.js";
import type { CompleteProfileDto } from "./dto.js";

@Injectable()
export class IdentityService {
  constructor(private readonly prisma: PrismaService) {}

  async login(claims: GoogleClaims): Promise<SesionActual> {
    const user = await this.prisma.client.$transaction(async (tx) => {
      const citizen = await tx.rol.upsert({
        where: { nombre: "ciudadano" },
        update: {},
        create: { nombre: "ciudadano" },
      });
      const account = await tx.usuario.upsert({
        where: { google_subject: claims.sub },
        create: {
          google_subject: claims.sub,
          correo: claims.email,
          correo_verificado: claims.email_verified,
          persona: {
            create: {
              nombres: claims.given_name ?? claims.name,
              apellidos: claims.family_name,
            },
          },
        },
        update: {
          correo: claims.email,
          correo_verificado: claims.email_verified,
          version: { increment: 1 },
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
      return tx.usuario.findUniqueOrThrow({
        where: { id_usuario: account.id_usuario },
        include: { persona: true, roles: { include: { rol: true } } },
      });
    });
    if (user.estado !== "activo")
      throw new UnauthorizedException("La cuenta no está activa.");
    return this.toSession(user);
  }

  async byGoogleSubject(subject: string): Promise<SesionActual> {
    const user = await this.prisma.client.usuario.findUnique({
      where: { google_subject: subject },
      include: { persona: true, roles: { include: { rol: true } } },
    });
    if (!user)
      throw new NotFoundException(
        "La cuenta de Google aún no está registrada.",
      );
    if (user.estado !== "activo")
      throw new UnauthorizedException("La cuenta no está activa.");
    return this.toSession(user);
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
    const user = await this.prisma.client.usuario.update({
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
    return this.toSession(user);
  }

  async eligibility(userId: string) {
    const user = await this.prisma.client.usuario.findUnique({
      where: { id_usuario: userId },
      include: { persona: true },
    });
    if (!user) throw new NotFoundException("Usuario no encontrado.");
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
