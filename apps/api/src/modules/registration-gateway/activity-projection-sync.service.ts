import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import { isUUID } from 'class-validator';
import { NotificationEventsService } from '../notification-events/notification-events.service.js';
import { RegistrationClient } from './registration-client.js';

@Injectable()
export class ActivityProjectionSyncService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: RegistrationClient,
    private readonly notifications: NotificationEventsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || !this.registration.enabled()) return;
    this.timer = setInterval(() => {
      void this.dispatchOne().catch(() => undefined);
    }, 2000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async dispatchOne(): Promise<boolean> {
    if (!this.registration.enabled()) return false;
    const claim = randomUUID();
    const activity = await this.prisma.client.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id_actividad: string }[]>`
        SELECT id_actividad FROM actividad
        WHERE version_sync_inscripciones < version_publicada + CASE WHEN estado = 'publicada' THEN 0 ELSE 1 END
          AND proximo_sync_inscripciones <= NOW()
          AND (reclamo_sync_inscripciones IS NULL OR vence_sync_inscripciones <= NOW())
        ORDER BY proximo_sync_inscripciones, id_actividad
        FOR UPDATE SKIP LOCKED LIMIT 1`;
      if (!rows[0]) return null;
      return tx.actividad.update({
        where: { id_actividad: rows[0].id_actividad },
        data: { reclamo_sync_inscripciones: claim, vence_sync_inscripciones: new Date(Date.now() + 30000) },
        include: { propuesta: true },
      });
    });
    if (!activity) return false;
    const snapshot = activity.contenido_aprobado_json;
    const approved = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
    const published = activity.estado === 'publicada';
    const version = activity.version_publicada + Number(!published);

    try {
      const previous = activity.propuesta.version_actual === activity.version_publicada ? activity.propuesta : null;
      const titulo = approved.titulo ?? previous?.titulo;
      const inicio = approved.inicio_previsto ?? previous?.inicio_previsto.toISOString();
      const cupo = approved.cupo_maximo ?? previous?.cupo_maximo;
      if (typeof titulo !== 'string' || typeof inicio !== 'string' || typeof cupo !== 'number') {
        throw new Error('La actividad no tiene una copia aprobada completa.');
      }
      const reply = await this.registration.request(`internal/activities/${activity.id_actividad}/capacity`, 'PUT', {
        body: {
          titulo,
          inicio,
          cupo_maximo: cupo,
          publicada: published,
          version,
          ...(activity.estado === 'cancelada' && activity.motivo_cancelacion && activity.cancelada_en
            ? { cancelacion: { motivo: activity.motivo_cancelacion, ocurrida_en: activity.cancelada_en.toISOString() } }
            : {}),
        },
      });
      if (!reply || typeof reply !== 'object' || !('version' in reply) ||
          reply.version !== version || !('publicada' in reply) || reply.publicada !== published) {
        throw new Error('No se confirmó la proyección de actividad.');
      }
      const recipients = 'canceladas' in reply && Array.isArray(reply.canceladas)
        ? (reply.canceladas as unknown[]).filter(
            (entry): entry is { id_usuario: string; id_inscripcion: string } =>
              !!entry && typeof entry === 'object' && 'id_usuario' in entry && 'id_inscripcion' in entry &&
              typeof entry.id_usuario === 'string' && typeof entry.id_inscripcion === 'string' &&
              isUUID(entry.id_usuario) && isUUID(entry.id_inscripcion),
          )
        : [];
      await this.prisma.client.$transaction(async (tx) => {
        const updated = await tx.actividad.updateMany({
          where: { id_actividad: activity.id_actividad, reclamo_sync_inscripciones: claim },
          data: {
            version_sync_inscripciones: version,
            reclamo_sync_inscripciones: null,
            vence_sync_inscripciones: null,
            proximo_sync_inscripciones: new Date(),
          },
        });
        if (!updated.count || !activity.cancelada_en || !activity.motivo_cancelacion || !recipients.length) return;
        const known = await tx.usuario.findMany({
          where: { id_usuario: { in: recipients.map((entry) => entry.id_usuario) } },
          select: { id_usuario: true },
        });
        const knownIds = new Set(known.map((user) => user.id_usuario));
        for (const recipient of recipients) {
          if (!knownIds.has(recipient.id_usuario)) continue;
          await this.notifications.enqueue({
            evento_clave: `actividad:${activity.id_actividad}:cancelada:${recipient.id_usuario}`,
            tipo_evento: 'actividad_cancelada',
            id_actividad: activity.id_actividad,
            id_inscripcion: recipient.id_inscripcion,
            id_destinatario: recipient.id_usuario,
            titulo: 'Actividad cancelada',
            mensaje: activity.motivo_cancelacion,
            ocurrido_en: activity.cancelada_en.toISOString(),
          }, tx);
        }
      });
    } catch {
      await this.prisma.client.actividad.updateMany({
        where: { id_actividad: activity.id_actividad, reclamo_sync_inscripciones: claim },
        data: {
          reclamo_sync_inscripciones: null,
          vence_sync_inscripciones: null,
          proximo_sync_inscripciones: new Date(Date.now() + 15000),
        },
      });
    }
    return true;
  }
}
