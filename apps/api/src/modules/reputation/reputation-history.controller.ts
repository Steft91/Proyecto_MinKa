import { Controller, Get, Injectable, Req, UseGuards } from '@nestjs/common';
import type { MovimientoReputacionPersonal } from '@minka/contracts';
import { PrismaService } from '../../database/prisma.service.js';
import type { SessionRequest } from '../access-control/session-request.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { ReputationClient } from './reputation-client.js';

@Injectable()
export class ReputationHistoryService {
  constructor(private readonly reputation: ReputationClient, private readonly prisma: PrismaService) {}

  async mine(userId: string): Promise<MovimientoReputacionPersonal[]> {
    const movements = await this.reputation.history(userId);
    const activityIds = new Set<string>();
    const registrationIds = new Set<string>();
    for (const movement of movements) {
      const attendance = movement.evento_id.match(/^attendance:([0-9a-f-]{36}):/i);
      const cancellation = movement.evento_id.match(/^registration:([0-9a-f-]{36}):late-cancellation$/i);
      if (attendance) activityIds.add(attendance[1]);
      if (cancellation) registrationIds.add(cancellation[1]);
    }
    const [activities, registrations] = await Promise.all([
      this.prisma.client.actividad.findMany({
        where: { id_actividad: { in: [...activityIds] } },
        include: { propuesta: { select: { titulo: true } } },
      }),
      this.prisma.client.inscripcion.findMany({
        where: { id_inscripcion: { in: [...registrationIds] }, id_usuario: userId },
        include: { actividad: { include: { propuesta: { select: { titulo: true } } } } },
      }),
    ]);
    const titles = new Map(activities.map((activity) => [activity.id_actividad, activity.propuesta.titulo]));
    for (const registration of registrations) titles.set(registration.id_actividad, registration.actividad.propuesta.titulo);
    return movements.map((movement) => {
      const activityId = movement.evento_id.match(/^attendance:([0-9a-f-]{36}):/i)?.[1]
        ?? movement.evento_id.match(/^registration:([0-9a-f-]{36}):late-cancellation$/i)?.[1];
      const activityName = activityId ? titles.get(activityId) : undefined;
      const explanation = movement.motivo?.trim() || this.explanation(movement.tipo);
      return {
        id_movimiento: movement.id_movimiento,
        creado_en: movement.creado_en,
        tipo: movement.tipo,
        actividad: activityName ?? this.movementLabel(movement.tipo),
        explicacion: explanation,
        puntos_delta: movement.puntos_delta,
        estrellas_delta: Number(movement.estrellas_delta),
        puntos_despues: movement.puntos_despues,
        estrellas_despues: Number(movement.estrellas_despues),
      };
    });
  }

  private movementLabel(type: string): string {
    return ({
      participacion: 'Actividad comunitaria',
      asistencia_sin_actividad: 'Actividad comunitaria',
      inasistencia: 'Actividad comunitaria',
      cancelacion_tardia: 'Inscripción a una actividad',
      correccion: 'Ajuste administrativo',
    } as Record<string, string>)[type] ?? 'Movimiento de reputación';
  }

  private explanation(type: string): string {
    return ({
      participacion: 'Completaste la actividad.',
      asistencia_sin_actividad: 'Asististe, pero se registró que no realizaste la actividad.',
      inasistencia: 'Se confirmó que no asististe a la actividad.',
      cancelacion_tardia: 'Cancelaste la inscripción con menos de 24 horas de anticipación.',
      correccion: 'Se realizó un ajuste administrativo a tu reputación.',
    } as Record<string, string>)[type] ?? 'Se actualizó tu reputación.';
  }
}

@Controller('reputation')
@UseGuards(GoogleSessionGuard)
export class ReputationHistoryController {
  constructor(private readonly history: ReputationHistoryService) {}

  @Get('me')
  mine(@Req() request: SessionRequest) {
    return this.history.mine(request.sesion!.id_usuario);
  }
}
