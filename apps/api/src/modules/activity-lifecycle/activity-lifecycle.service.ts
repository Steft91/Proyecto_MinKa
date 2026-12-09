import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { GestionActividad, SesionActual } from '@minka/contracts';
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
    return this.toManagement(activity);
  }

  async cancel(sesion: SesionActual | undefined, id: string, motivo: string): Promise<GestionActividad> {
    return this.prisma.client.$transaction(async (tx) => {
      const { activity, actual } = await this.lockManagedActivity(tx, sesion, id);
      if (activity.estado === 'cancelada' && activity.motivo_cancelacion === motivo) {
        return this.toManagement(activity);
      }
      this.assertPublished(activity.estado);
      const now = new Date();
      const cancelled = await tx.actividad.update({
        where: { id_actividad: id },
        data: { estado: 'cancelada', cancelada_en: now, motivo_cancelacion: motivo },
        include: { propuesta: true },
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
      return this.toManagement(cancelled);
    });
  }

  private async lockManagedActivity(
    tx: Prisma.TransactionClient,
    sesion: SesionActual | undefined,
    id: string,
  ) {
    const actual = await this.proposals.getCurrentSession(sesion, tx);
    await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${id}::uuid FOR UPDATE`;
    const activity = await this.findActivity(tx, id);
    this.assertManager(actual, activity.id_organizador_actual);
    return { activity, actual };
  }

  private async findActivity(tx: Prisma.TransactionClient, id: string) {
    const activity = await tx.actividad.findUnique({
      where: { id_actividad: id },
      include: { propuesta: true },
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

  private toManagement(activity: Awaited<ReturnType<ActivityLifecycleService['findActivity']>>): GestionActividad {
    const snapshot = activity.contenido_aprobado_json;
    const title = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot.titulo
      : undefined;
    return {
      id_actividad: activity.id_actividad,
      id_propuesta: activity.id_propuesta,
      titulo: typeof title === 'string' ? title : activity.propuesta.titulo,
      estado: activity.estado,
      motivo_cancelacion: activity.motivo_cancelacion,
    };
  }
}
