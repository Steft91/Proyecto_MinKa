import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { CrearPropuesta, GestionActividad, PropuestaPropia, ReprogramarActividad, SesionActual } from '@minka/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEventsService } from '../notification-events/notification-events.service.js';
import { ProposalsService } from '../proposals/proposals.service.js';

const occupyingStates = ['activa', 'pendiente_suspension'] as const;

@Injectable()
export class ActivityLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
    private readonly proposals: ProposalsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationEventsService,
  ) {}

  async management(sesion: SesionActual | undefined, id: string): Promise<GestionActividad> {
    const actual = await this.proposals.getCurrentSession(sesion);
    const activity = await this.findActivity(this.prisma.client, id);
    this.assertManager(actual, activity.id_organizador_actual);
    return this.toManagement(activity, actual);
  }

  async cancel(sesion: SesionActual | undefined, id: string, motivo: string): Promise<GestionActividad> {
    return this.prisma.client.$transaction(async (tx) => {
      const { activity, actual } = await this.lockManagedActivity(tx, sesion, id);
      if (activity.estado === 'cancelada' && activity.motivo_cancelacion === motivo) {
        return this.toManagement(activity, actual);
      }
      this.assertPublished(activity.estado);
      const now = new Date();
      const cancelled = await tx.actividad.update({
        where: { id_actividad: id },
        data: { estado: 'cancelada', cancelada_en: now, motivo_cancelacion: motivo },
        include: { propuesta: { include: { categoria: true } } },
      });
      const active = await tx.inscripcion.findMany({
        where: { id_actividad: id, estado: { in: [...occupyingStates] } },
        select: { id_usuario: true, id_inscripcion: true },
      });
      await tx.inscripcion.updateMany({
        where: { id_actividad: id, estado: { in: [...occupyingStates] } },
        data: {
          estado: 'cancelada_actividad',
          cancelada_en: now,
          motivo_cancelacion: motivo,
          penalizacion_cancelacion_aplicada: false,
        },
      });
      const key = `actividad:${id}:cancelada`;
      await this.audit.record({
        entidad_afectada: 'actividad',
        identificador_afectado: id,
        id_actor: actual.id_usuario,
        accion: 'actividad_cancelada',
        estado_anterior: activity.estado,
        estado_nuevo: cancelled.estado,
        motivo,
        evento_clave: key,
      }, tx);
      for (const registration of active) {
        await this.notifications.enqueue({
          evento_clave: `${key}:${registration.id_usuario}`,
          tipo_evento: 'actividad_cancelada',
          id_destinatario: registration.id_usuario,
          id_actividad: id,
          id_inscripcion: registration.id_inscripcion,
          titulo: 'Actividad cancelada',
          mensaje: motivo,
          ocurrido_en: now.toISOString(),
        }, tx);
      }
      if (!active.some((registration) => registration.id_usuario === activity.id_organizador_actual)) {
        await this.notifications.enqueue({
          evento_clave: `${key}:${activity.id_organizador_actual}`,
          tipo_evento: 'actividad_cancelada',
          id_destinatario: activity.id_organizador_actual,
          id_actividad: id,
          titulo: 'Actividad cancelada',
          mensaje: motivo,
          ocurrido_en: now.toISOString(),
        }, tx);
      }
      return this.toManagement(cancelled, actual);
    });
  }

  async reschedule(
    sesion: SesionActual | undefined,
    id: string,
    input: ReprogramarActividad,
    key?: string,
  ): Promise<PropuestaPropia> {
    if (!key || !isUUID(key)) {
      throw new BadRequestException({ codigo: 'CLAVE_INVALIDA', mensaje: 'La reprogramación requiere una clave de solicitud válida.' });
    }
    return this.prisma.client.$transaction(async (tx) => {
      const { activity, actual } = await this.lockManagedActivity(tx, sesion, id);
      this.assertPublished(activity.estado);
      if (activity.id_organizador_actual !== actual.id_usuario) {
        throw new ForbiddenException({ codigo: 'ORGANIZADOR_REQUERIDO', mensaje: 'Solo el organizador actual puede solicitar la reprogramación.' });
      }
      const snapshot = this.recoverPublishedContent(activity);
      const start = new Date(input.inicio_previsto).toISOString();
      const end = new Date(input.fin_previsto).toISOString();
      if (start === new Date(snapshot.inicio_previsto).toISOString() && end === new Date(snapshot.fin_previsto).toISOString()) {
        throw new BadRequestException({ codigo: 'HORARIO_SIN_CAMBIOS', mensaje: 'Selecciona un horario diferente.' });
      }
      const proposal = await this.proposals.createLinked(
        tx,
        actual,
        { ...snapshot, inicio_previsto: start, fin_previsto: end },
        { proposalId: activity.id_propuesta, reason: input.motivo },
        key,
      );
      await this.audit.record({
        entidad_afectada: 'actividad',
        identificador_afectado: id,
        id_actor: actual.id_usuario,
        accion: 'reprogramacion_solicitada',
        estado_anterior: activity.estado,
        estado_nuevo: activity.estado,
        motivo: input.motivo,
        metadatos_json: { id_propuesta_reprogramacion: proposal.id_propuesta },
        evento_clave: `actividad:${id}:reprogramacion:${proposal.id_propuesta}`,
      }, tx);
      await this.notifications.enqueue({
        evento_clave: `actividad:${id}:reprogramacion:${proposal.id_propuesta}:${actual.id_usuario}`,
        tipo_evento: 'actividad_reprogramacion_solicitada',
        id_destinatario: actual.id_usuario,
        id_actividad: id,
        id_propuesta: proposal.id_propuesta,
        titulo: 'Reprogramación enviada',
        mensaje: 'El nuevo horario está pendiente de evaluación. Las inscripciones siguen en la actividad original.',
        ocurrido_en: new Date().toISOString(),
      }, tx);
      return proposal;
    });
  }

  private recoverPublishedContent(
    activity: Awaited<ReturnType<ActivityLifecycleService['findActivity']>>,
  ): CrearPropuesta {
    const { id_propuesta: _id, version_actual: _version, ...fallback } =
      this.proposals.toEvaluable(activity.propuesta);
    const snapshot = activity.contenido_aprobado_json;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return fallback;
    return Object.fromEntries(
      Object.keys(fallback).map((key) => [
        key,
        snapshot[key] ?? (activity.version_publicada === activity.propuesta.version_actual
          ? fallback[key as keyof CrearPropuesta]
          : undefined),
      ]),
    ) as CrearPropuesta;
  }

  private async lockManagedActivity(
    tx: Prisma.TransactionClient,
    sesion: SesionActual | undefined,
    id: string,
  ) {
    await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${id}::uuid FOR UPDATE`;
    if (sesion) {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${sesion.id_usuario}::uuid FOR NO KEY UPDATE`;
    }
    const actual = await this.proposals.getCurrentSession(sesion, tx);
    const activity = await this.findActivity(tx, id);
    this.assertManager(actual, activity.id_organizador_actual);
    return { activity, actual };
  }

  private async findActivity(tx: Prisma.TransactionClient, id: string) {
    const activity = await tx.actividad.findUnique({
      where: { id_actividad: id },
      include: { propuesta: { include: { categoria: true } } },
    });
    if (!activity) throw new NotFoundException({ codigo: 'ACTIVIDAD_NO_ENCONTRADA', mensaje: 'La actividad no existe.' });
    return activity;
  }

  private assertManager(sesion: SesionActual, organizer: string): void {
    this.access.assertActive(sesion);
    if (sesion.id_usuario !== organizer && !this.access.getPermissions(sesion).puede_administrar) {
      throw new ForbiddenException({ codigo: 'ACTIVIDAD_AJENA', mensaje: 'Solo el organizador actual o un administrador puede gestionar esta actividad.' });
    }
  }

  private assertPublished(estado: string): void {
    if (estado !== 'publicada') {
      throw new ConflictException({ codigo: 'ACTIVIDAD_NO_PUBLICADA', mensaje: 'La actividad ya no admite este cambio.' });
    }
  }

  private toManagement(
    activity: Awaited<ReturnType<ActivityLifecycleService['findActivity']>>,
    session: SesionActual,
  ): GestionActividad {
    const snapshot = activity.contenido_aprobado_json;
    const title = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot.titulo
      : undefined;
    const content = this.recoverPublishedContent(activity);
    return {
      id_actividad: activity.id_actividad,
      id_propuesta: activity.id_propuesta,
      titulo: typeof title === 'string' ? title : activity.propuesta.titulo,
      estado: activity.estado,
      motivo_cancelacion: activity.motivo_cancelacion,
      puede_reprogramar: activity.estado === 'publicada' && session.id_usuario === activity.id_organizador_actual
        && this.access.canPropose(session),
      puede_administrar: this.access.getPermissions(session).puede_administrar,
      inicio_previsto: content.inicio_previsto,
      fin_previsto: content.fin_previsto,
      puede_gestionar_asistencia: session.id_usuario === activity.id_organizador_actual,
    };
  }
}
