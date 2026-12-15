import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  CuentaIdentidad,
  CuentaPreexistente,
  SesionActual,
} from '@minka/contracts';
import { PrismaService } from '../../database/prisma.service.js';
import type { GoogleIdentityClaims } from './google-identity.types.js';
import type { CompleteProfileDto } from './complete-profile.dto.js';
import { IdentityClient } from './identity-client.js';

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityClient,
  ) {}

  async loginWithGoogle(claims: GoogleIdentityClaims): Promise<SesionActual> {
    if (this.identity.enabled()) {
      const { sub, email, email_verified, name, given_name, family_name } =
        claims;
      return this.withIdentity(sub, (legacy) =>
        this.identity.request(sub, 'login', 'POST', {
          sub,
          email,
          email_verified,
          name,
          given_name,
          family_name,
          cuenta_preexistente: legacy,
        }),
      );
    }
    const user = await this.prisma.client.usuario.upsert({
      where: { google_subject: claims.sub },
      create: {
        google_subject: claims.sub,
        correo: claims.email,
        correo_verificado: claims.email_verified,
        perfil_completo: false,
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
      },
      include: { roles: { include: { rol: true } } },
    });

    if (user.estado !== 'activo') {
      throw new UnauthorizedException('La cuenta no está activa.');
    }

    return this.toSession(user);
  }

  async getSessionByGoogleSubject(subject: string): Promise<SesionActual> {
    if (this.identity.enabled()) {
      const session = await this.withIdentity(subject, () =>
        this.identity.request(
          subject,
          `${encodeURIComponent(subject)}?includeInactive=true`,
          'GET',
        ),
      );
      if (session.estado !== 'activo')
        throw new UnauthorizedException('La cuenta no está activa.');
      return session;
    }
    const user = await this.prisma.client.usuario.findUnique({
      where: { google_subject: subject },
      include: { roles: { include: { rol: true } } },
    });
    if (!user) {
      throw new NotFoundException(
        'La cuenta de Google aún no está registrada.',
      );
    }
    if (user.estado !== 'activo') {
      throw new UnauthorizedException('La cuenta no está activa.');
    }
    return this.toSession(user);
  }

  async completeProfile(
    userId: string,
    input: CompleteProfileDto,
  ): Promise<SesionActual> {
    if (this.identity.enabled()) {
      const user = await this.prisma.client.usuario.findUniqueOrThrow({
        where: { id_usuario: userId },
      });
      const subject = user.google_subject;
      return this.withIdentity(subject, () =>
        this.identity.request(
          subject,
          `${encodeURIComponent(subject)}/profile/${userId}`,
          'PATCH',
          input,
        ),
      );
    }
    const birthDate = new Date(input.fecha_nacimiento);
    const today = new Date();
    const cutoff = new Date(
      Date.UTC(
        today.getUTCFullYear() - 18,
        today.getUTCMonth(),
        today.getUTCDate(),
      ),
    );
    if (birthDate > cutoff) {
      throw new ForbiddenException(
        'La persona debe tener al menos 18 años.',
      );
    }
    const user = await this.prisma.client.usuario.update({
      where: { id_usuario: userId },
      data: {
        perfil_completo: true,
        persona: {
          update: {
            nombres: input.nombres.trim(),
            apellidos: input.apellidos.trim(),
            fecha_nacimiento: birthDate,
            sector_residencia: input.sector_residencia.trim(),
          },
        },
      },
      include: { roles: { include: { rol: true } } },
    });
    return this.toSession(user);
  }

  private withIdentity(
    subject: string,
    getAccount: (legacy?: CuentaPreexistente) => Promise<CuentaIdentidad>,
  ): Promise<SesionActual> {
    return this.prisma.client.$transaction(
      async (tx) => {
        // Serialize projection writes for the same account, including concurrent logins.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${subject}, 0))`;
        const existing = await tx.usuario.findUnique({
          where: { google_subject: subject },
          include: { persona: true },
        });
        const legacy = existing
          ? {
              id_usuario: existing.id_usuario,
              estado: existing.estado,
              perfil_completo: existing.perfil_completo,
              perfil: {
                nombres: existing.persona.nombres,
                apellidos: existing.persona.apellidos,
                fecha_nacimiento:
                  existing.persona.fecha_nacimiento?.toISOString() ?? null,
                sector_residencia: existing.persona.sector_residencia,
              },
            }
          : undefined;
        const { sesion, perfil, version_reputacion } = await getAccount(legacy);
        const claimed = await tx.usuario.findUnique({
          where: { id_usuario: sesion.id_usuario },
          select: { google_subject: true },
        });
        if (
          (existing && existing.id_usuario !== sesion.id_usuario) ||
          (claimed && claimed.google_subject !== subject)
        ) {
          throw new ConflictException(
            'El UUID de Identidad no coincide con la cuenta local.',
          );
        }
        const data = {
          correo: sesion.correo,
          correo_verificado: sesion.correo_verificado,
          perfil_completo: sesion.perfil_completo,
          estado: sesion.estado,
          ...(typeof version_reputacion === 'number' && version_reputacion > (existing?.version_reputacion ?? 0)
            ? { version_reputacion, puntos: sesion.puntos, estrellas: sesion.estrellas } : {}),
        };
        const person = {
          ...perfil,
          fecha_nacimiento: perfil.fecha_nacimiento
            ? new Date(perfil.fecha_nacimiento)
            : null,
        };
        const include = { roles: { include: { rol: true } } } as const;
        const user = existing
          ? await tx.usuario.update({
              where: { id_usuario: existing.id_usuario },
              data: { ...data, persona: { update: person } },
              include,
            })
          : await tx.usuario.create({
              data: {
                ...data,
                id_usuario: sesion.id_usuario,
                google_subject: subject,
                persona: { create: person },
              },
              include,
            });
        // Local permissions and reputation still belong to the existing Sprint 2 flows.
        return { ...this.toSession(user), mayor_edad: sesion.mayor_edad };
      },
      { timeout: 10000 },
    );
  }

  private toSession(user: {
    id_usuario: string;
    correo: string;
    correo_verificado: boolean;
    perfil_completo: boolean;
    estado: 'activo' | 'suspendido';
    puntos: number;
    estrellas: { toNumber(): number };
    roles: Array<{ rol: { nombre: string } }>;
  }): SesionActual {
    return {
      id_usuario: user.id_usuario,
      correo: user.correo,
      correo_verificado: user.correo_verificado,
      perfil_completo: user.perfil_completo,
      mayor_edad: user.perfil_completo,
      estado: user.estado,
      roles: user.roles.map(
        ({ rol }) => rol.nombre as SesionActual['roles'][number],
      ),
      puntos: user.puntos,
      estrellas: user.estrellas.toNumber(),
    };
  }
}
