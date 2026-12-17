import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { PrismaService } from "./database/prisma.service.js";
import type {
  ActivityCapacityProjectionDto,
  UserEligibilityProjectionDto,
} from "./dto/projection.dto.js";
import type { CancelRegistrationDto } from "./dto/cancel-registration.dto.js";
import type { Prisma } from "./generated/prisma/client.js";
import { readOfficialEligibility, readOfficialStateAt } from "./identity-eligibility.js";
import { randomUUID } from "node:crypto";

const ACTIVE_STATUS = "activa";
const PENDING_SUSPENSION = "pendiente_suspension";
const CANCELLED_BY_USER = "cancelada_ciudadano";
const CANCELLED_BY_SUSPENSION = "cancelada_suspension";
const LATE_CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;
type Eligibility = Omit<UserEligibilityProjectionDto, "estado_desde">;

export function withinLateCancellationWindow(startsAt: Date, now: Date) {
  return startsAt.getTime() - now.getTime() <= LATE_CANCEL_WINDOW_MS;
}

function isEligible(projection: Eligibility) {
  return projection.cuenta_activa && projection.perfil_completo && projection.mayor_edad;
}

function sameEligibility(left: Eligibility, right: Eligibility) {
  return left.version === right.version && left.cuenta_activa === right.cuenta_activa &&
    left.perfil_completo === right.perfil_completo && left.mayor_edad === right.mayor_edad;
}

function assertCurrentEligibility(
  official: UserEligibilityProjectionDto | undefined,
  projection: Eligibility | null,
) {
  if (official && (!projection || !sameEligibility(projection, official))) {
    throw new ServiceUnavailableException({
      codigo: "ELEGIBILIDAD_PENDIENTE",
      mensaje: "La elegibilidad aún no está sincronizada. Intenta de nuevo.",
    });
  }
}

@Injectable()
export class RegistrationService {
  constructor(private readonly prisma: PrismaService) {}

  async getAttendanceRoster(activityId: string) {
    return this.prisma.client.inscripcion.findMany({
      where: {
        id_actividad: activityId,
        estado: ACTIVE_STATUS,
      },
      orderBy: [{ inscrita_en: "asc" }, { id_inscripcion: "asc" }],
      select: { id_inscripcion: true, id_usuario: true, estado: true },
    });
  }

  async getAvailability(ids: string[]) {
    const rows = await this.prisma.client.proyeccionActividad.findMany({
      where: { id_actividad: { in: ids }, publicada: true, inicio: { gt: new Date() } },
      select: {
        id_actividad: true,
        cupo_maximo: true,
        _count: { select: { inscripciones: { where: { estado: { in: [ACTIVE_STATUS, PENDING_SUSPENSION] } } } } },
      },
    });
    return rows.map((row) => ({
      id_actividad: row.id_actividad,
      cupos_disponibles: Math.max(0, row.cupo_maximo - row._count.inscripciones),
    }));
  }

  async upsertActivityProjection(
    activityId: string,
    input: ActivityCapacityProjectionDto,
  ) {
    if (input.cancelacion && input.publicada) {
      throw new BadRequestException("Una actividad cancelada no puede estar publicada.");
    }
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_actividad FROM actividad_proyeccion WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
      const existing = await tx.proyeccionActividad.findUnique({
        where: { id_actividad: activityId },
      });
      if (existing && input.version === existing.version
          && existing.titulo === input.titulo.trim()
          && existing.inicio.getTime() === Date.parse(input.inicio)
          && existing.cupo_maximo === input.cupo_maximo && existing.publicada === input.publicada) {
        return this.capacityResult(tx, existing, input.cancelacion?.ocurrida_en);
      }
      if (existing && input.version <= existing.version) {
        throw new ConflictException({
          codigo: "VERSION_ACTIVIDAD_OBSOLETA",
          mensaje: "La versión recibida no es más reciente.",
        });
      }

      const occupied = await tx.inscripcion.count({
        where: {
          id_actividad: activityId,
          estado: { in: [ACTIVE_STATUS, PENDING_SUSPENSION] },
        },
      });
      if (input.publicada && input.cupo_maximo < occupied) {
        throw new ConflictException({
          codigo: "CUPO_MENOR_A_INSCRITOS",
          mensaje:
            "No se puede reducir el cupo por debajo de las inscripciones activas.",
        });
      }

      const data = {
        titulo: input.titulo.trim(),
        inicio: new Date(input.inicio),
        cupo_maximo: input.cupo_maximo,
        publicada: input.publicada,
        version: input.version,
      };
      const projection = existing
        ? await tx.proyeccionActividad.update({
            where: { id_actividad: activityId },
            data,
          })
        : await tx.proyeccionActividad.create({
            data: { id_actividad: activityId, ...data },
          });
      if (input.cancelacion) {
        const registrations = await tx.inscripcion.findMany({
          where: { id_actividad: activityId, estado: { in: [ACTIVE_STATUS, PENDING_SUSPENSION] } },
          select: { id_inscripcion: true, id_usuario: true },
        });
        for (const registration of registrations) {
          // A citizen cancellation racing this event keeps its original result.
          const cancelled = await tx.inscripcion.updateMany({
            where: { id_inscripcion: registration.id_inscripcion, estado: { in: [ACTIVE_STATUS, PENDING_SUSPENSION] } },
            data: { estado: "cancelada_actividad", motivo_cancelacion: input.cancelacion.motivo, cancelada_en: new Date(input.cancelacion.ocurrida_en), penalizacion_pendiente: false },
          });
          if (!cancelled.count) continue;
          await tx.eventoOutbox.create({
            data: {
              evento_clave: `registration:${registration.id_inscripcion}:activity-cancelled:${input.version}`,
              tipo_evento: "RegistrationReleasedForActivityCancellation.v1",
              id_agregado: registration.id_inscripcion,
              payload_json: {
                registrationId: registration.id_inscripcion,
                userId: registration.id_usuario,
                activityId,
                reason: input.cancelacion.motivo,
              },
            },
          });
        }
      }
      return this.capacityResult(tx, projection, input.cancelacion?.ocurrida_en);
    });
  }

  private async capacityResult(
    tx: Prisma.TransactionClient,
    projection: { id_actividad: string; version: number; publicada: boolean },
    cancelledAt?: string,
  ) {
    const canceladas = cancelledAt ? await tx.inscripcion.findMany({
      where: { id_actividad: projection.id_actividad, estado: "cancelada_actividad", cancelada_en: new Date(cancelledAt) },
      select: { id_usuario: true, id_inscripcion: true },
    }) : [];
    return { ...projection, canceladas };
  }

  async upsertEligibilityProjection(
    userId: string,
    input: UserEligibilityProjectionDto,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
      await tx.$queryRaw`SELECT id_usuario FROM elegibilidad_usuario_proyeccion WHERE id_usuario = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.proyeccionElegibilidad.findUnique({
        where: { id_usuario: userId },
      });
      if (existing && input.version <= existing.version) {
        if (sameEligibility(existing, input)) {
          if (input.estado_desde && !existing.estado_desde) {
            return tx.proyeccionElegibilidad.update({
              where: { id_usuario: userId }, data: { estado_desde: new Date(input.estado_desde) },
            });
          }
          if (!input.estado_desde || existing.estado_desde?.getTime() === Date.parse(input.estado_desde)) return existing;
        }
        throw new ConflictException({
          codigo: "VERSION_CUENTA_OBSOLETA",
          mensaje: "La versión recibida no es más reciente.",
        });
      }
      if (existing && input.estado_desde && input.version > existing.version + 1) {
        throw new ConflictException({
          codigo: "VERSION_CUENTA_INTERMEDIA_PENDIENTE",
          mensaje: "La actualización anterior de Identidad aún no llegó.",
        });
      }
      const data = {
        cuenta_activa: input.cuenta_activa,
        perfil_completo: input.perfil_completo,
        mayor_edad: input.mayor_edad,
        version: input.version,
        estado_desde: input.estado_desde ? new Date(input.estado_desde)
          : existing?.cuenta_activa === input.cuenta_activa ? existing.estado_desde : null,
      };
      const projection = existing
        ? tx.proyeccionElegibilidad.update({
            where: { id_usuario: userId },
            data,
          })
        : tx.proyeccionElegibilidad.create({
            data: { id_usuario: userId, ...data },
          });
      const savedProjection = await projection;

      if (!input.cuenta_activa) {
        const registrations = await tx.inscripcion.findMany({
          where: { id_usuario: userId, estado: ACTIVE_STATUS },
          select: { id_inscripcion: true, id_actividad: true },
        });
        for (const registration of registrations) {
          await tx.inscripcion.update({
            where: { id_inscripcion: registration.id_inscripcion },
            data: { estado: PENDING_SUSPENSION, suspension_version: input.version, suspension_desde: data.estado_desde },
          });
          await tx.eventoOutbox.create({
            data: {
              evento_clave: `registration:${registration.id_inscripcion}:suspension-pending:${input.version}`,
              tipo_evento: "RegistrationSuspensionPending.v1",
              id_agregado: registration.id_inscripcion,
              payload_json: {
                registrationId: registration.id_inscripcion,
                userId,
                activityId: registration.id_actividad,
                accountVersion: input.version,
                effectiveAt: data.estado_desde?.toISOString() ?? null,
              } as Prisma.InputJsonValue,
            },
          });
        }
      } else if (!existing?.cuenta_activa) {
        const cutoff = new Date((data.estado_desde?.getTime() ?? Date.now()) + LATE_CANCEL_WINDOW_MS);
        const registrations = await tx.inscripcion.findMany({
          where: {
            id_usuario: userId,
            estado: PENDING_SUSPENSION,
            actividad: { inicio: { gte: cutoff }, publicada: true },
          },
          select: { id_inscripcion: true },
        });
        for (const registration of registrations) {
          await tx.inscripcion.updateMany({
            where: {
              id_inscripcion: registration.id_inscripcion,
              estado: PENDING_SUSPENSION,
            },
            data: { estado: ACTIVE_STATUS, suspension_version: null, suspension_desde: null },
          });
          await tx.eventoOutbox.create({
            data: {
              evento_clave: `registration:${registration.id_inscripcion}:reactivated:${input.version}`,
              tipo_evento: "RegistrationReactivated.v1", id_agregado: registration.id_inscripcion,
              payload_json: { registrationId: registration.id_inscripcion, userId, accountVersion: input.version, effectiveAt: data.estado_desde?.toISOString() ?? null },
            },
          });
        }
      }
      return savedProjection;
    });
  }

  async create(userId: string, activityId: string) {
    const official = await readOfficialEligibility(userId);
    if (official && !isEligible(official)) {
      throw new ForbiddenException({ codigo: "CUENTA_NO_ELEGIBLE", mensaje: "Tu cuenta debe estar activa, tener el perfil completo y ser mayor de edad para inscribirte." });
    }
    return this.prisma.client.$transaction(async (tx) => {
      // Serialize reservations per activity so simultaneous requests cannot oversell capacity.
      await tx.$queryRaw`SELECT id_actividad FROM actividad_proyeccion WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id_usuario FROM elegibilidad_usuario_proyeccion WHERE id_usuario = ${userId}::uuid FOR UPDATE`;

      const eligibility = await tx.proyeccionElegibilidad.findUnique({
        where: { id_usuario: userId },
      });
      assertCurrentEligibility(official, eligibility);
      if (!eligibility || !isEligible(eligibility)) {
        throw new ForbiddenException({
          codigo: "CUENTA_NO_ELEGIBLE",
          mensaje:
            "Tu cuenta debe estar activa, tener el perfil completo y ser mayor de edad para inscribirte.",
        });
      }

      const activity = await tx.proyeccionActividad.findUnique({
        where: { id_actividad: activityId },
      });
      if (!activity || !activity.publicada) {
        throw new NotFoundException({
          codigo: "ACTIVIDAD_NO_DISPONIBLE",
          mensaje: "La actividad no está publicada o no existe.",
        });
      }
      if (activity.inicio.getTime() <= Date.now()) {
        throw new UnprocessableEntityException({
          codigo: "ACTIVIDAD_NO_FUTURA",
          mensaje: "Solo puedes inscribirte en actividades futuras.",
        });
      }

      const existing = await tx.inscripcion.findUnique({
        where: {
          id_usuario_id_actividad: {
            id_usuario: userId,
            id_actividad: activityId,
          },
        },
      });
      if (
        existing &&
        ![CANCELLED_BY_USER, CANCELLED_BY_SUSPENSION].includes(existing.estado)
      ) {
        throw new ConflictException({
          codigo: "INSCRIPCION_DUPLICADA",
          mensaje: "Ya tienes una inscripción para esta actividad.",
        });
      }

      const occupied = await tx.inscripcion.count({
        where: {
          id_actividad: activityId,
          estado: { in: [ACTIVE_STATUS, PENDING_SUSPENSION] },
        },
      });
      if (occupied >= activity.cupo_maximo) {
        throw new ConflictException({
          codigo: "CUPOS_AGOTADOS",
          mensaje: "No hay cupos disponibles.",
        });
      }

      const now = new Date();
      const registration = existing
        ? await tx.inscripcion.update({
            where: { id_inscripcion: existing.id_inscripcion },
            data: {
              estado: ACTIVE_STATUS,
              inscrita_en: now,
              cancelada_en: null,
              motivo_cancelacion: null,
              penalizacion_pendiente: false,
              suspension_version: null,
              suspension_desde: null,
            },
          })
        : await tx.inscripcion.create({
            data: { id_usuario: userId, id_actividad: activityId },
          });

      await tx.eventoOutbox.create({
        data: {
          evento_clave: `registration:${registration.id_inscripcion}:created:${randomUUID()}`,
          tipo_evento: "RegistrationCreated.v1",
          ocurrido_en: now,
          id_agregado: registration.id_inscripcion,
          payload_json: {
            registrationId: registration.id_inscripcion,
            userId,
            activityId,
          },
        },
      });
      return { ...registration, actividad: activity };
    });
  }

  getMine(userId: string) {
    return this.prisma.client.inscripcion.findMany({
      where: { id_usuario: userId },
      orderBy: { inscrita_en: "desc" },
      include: { actividad: true },
    });
  }

  async cancel(
    userId: string,
    registrationId: string,
    input?: CancelRegistrationDto,
  ) {
    const initial = await this.prisma.client.inscripcion.findUnique({
      where: { id_inscripcion: registrationId },
      select: { estado: true, id_usuario: true },
    });
    if (!initial) throw new NotFoundException("Inscripción no encontrada.");
    if (initial.id_usuario !== userId)
      throw new ForbiddenException("No puedes cancelar una inscripción ajena.");
    const initialPendingSuspension = initial.estado === PENDING_SUSPENSION;
    const official = initialPendingSuspension ? undefined : await readOfficialEligibility(userId);
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM elegibilidad_usuario_proyeccion WHERE id_usuario = ${userId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id_inscripcion FROM inscripcion WHERE id_inscripcion = ${registrationId}::uuid FOR UPDATE`;
      const registration = await tx.inscripcion.findUnique({
        where: { id_inscripcion: registrationId },
        include: { actividad: true },
      });
      if (!registration)
        throw new NotFoundException("Inscripción no encontrada.");
      if (registration.id_usuario !== userId)
        throw new ForbiddenException(
          "No puedes cancelar una inscripción ajena.",
        );
      const pendingSuspension = registration.estado === PENDING_SUSPENSION;
      if (!pendingSuspension && registration.estado !== ACTIVE_STATUS)
        throw new ConflictException("La inscripción ya no está activa.");

      const now = new Date();
      if (registration.actividad.inicio.getTime() <= now.getTime()) {
        throw new ConflictException({
          codigo: "CANCELACION_CERRADA",
          mensaje: "No se puede cancelar una inscripción cuando la actividad ya inició.",
        });
      }
      if (!pendingSuspension) {
        const eligibility = await tx.proyeccionElegibilidad.findUnique({
          where: { id_usuario: userId },
        });
        if ((official && !isEligible(official)) || !eligibility || !isEligible(eligibility)) {
          throw new ForbiddenException(
            "Tu cuenta debe estar activa, tener el perfil completo y ser mayor de edad para cancelar una inscripción.",
          );
        }
        assertCurrentEligibility(official, eligibility);
      } else if (!initialPendingSuspension) {
        throw new ConflictException("La inscripción cambió de estado; vuelve a consultar tus inscripciones.");
      }
      const late = withinLateCancellationWindow(registration.actividad.inicio, now);
      const updated = await tx.inscripcion.update({
        where: { id_inscripcion: registrationId },
        data: {
          estado: CANCELLED_BY_USER,
          cancelada_en: now,
          motivo_cancelacion: input?.motivo?.trim() || null,
          penalizacion_pendiente: !pendingSuspension && late && !registration.penalizacion_confirmada_en,
        },
      });
      await tx.eventoOutbox.create({
        data: {
          evento_clave: `registration:${registrationId}:cancelled:${randomUUID()}`,
          tipo_evento: "RegistrationCancelled.v1",
          ocurrido_en: now,
          id_agregado: registrationId,
          payload_json: {
            registrationId,
            userId,
            activityId: registration.id_actividad,
            lateCancellation: !pendingSuspension && late,
            activityStartsAt: registration.actividad.inicio.toISOString(),
            reason: input?.motivo?.trim() || null,
          },
        },
      });
      return updated;
    });
  }

  async processSuspensions(cutoff: Date): Promise<number> {
    const due = await this.prisma.client.inscripcion.findMany({
      where: {
        estado: PENDING_SUSPENSION,
        actividad: { inicio: { lte: cutoff } },
      },
      select: { id_inscripcion: true, id_usuario: true, suspension_version: true, suspension_desde: true,
        actividad: { select: { inicio: true } } },
      take: 100,
      orderBy: { id_inscripcion: "asc" },
    });
    let released = 0;
    for (const candidate of due) {
      const deadline = candidate.actividad.inicio.getTime() - LATE_CANCEL_WINDOW_MS;
      const effective = new Date(Math.max(deadline, candidate.suspension_desde?.getTime() ?? deadline));
      if (effective > new Date()) continue;
      try {
        if (await readOfficialStateAt(candidate.id_usuario, effective) === true) continue;
      } catch {
        // Until Identity can confirm the state at the cutoff, keep the seat reserved.
        continue;
      }
      const changed = await this.prisma.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id_inscripcion FROM inscripcion WHERE id_inscripcion = ${candidate.id_inscripcion}::uuid FOR UPDATE`;
        const current = await tx.inscripcion.findUnique({
          where: { id_inscripcion: candidate.id_inscripcion },
          include: { actividad: true },
        });
        if (
          !current ||
          current.estado !== PENDING_SUSPENSION ||
          current.suspension_version !== candidate.suspension_version ||
          current.actividad.inicio.getTime() !== candidate.actividad.inicio.getTime() ||
          current.actividad.inicio > cutoff
        )
          return false;
        const now = new Date();
        await tx.inscripcion.update({
          where: { id_inscripcion: current.id_inscripcion },
          data: {
            estado: CANCELLED_BY_SUSPENSION,
            cancelada_en: now,
            penalizacion_pendiente: false,
          },
        });
        await tx.eventoOutbox.create({
          data: {
            evento_clave: `registration:${current.id_inscripcion}:suspension-release:${current.suspension_version ?? current.inscrita_en.getTime()}`,
            tipo_evento: "RegistrationReleasedForSuspension.v1",
            id_agregado: current.id_inscripcion,
            payload_json: {
              registrationId: current.id_inscripcion,
              userId: current.id_usuario,
              activityId: current.id_actividad,
              accountVersion: current.suspension_version,
              effectiveAt: effective.toISOString(),
            } as Prisma.InputJsonValue,
          },
        });
        return true;
      });
      if (changed) released += 1;
    }
    return released;
  }
}
