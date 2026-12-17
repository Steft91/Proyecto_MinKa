import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PanelReasignacion, SesionActual, SolicitudReasignacion } from '@minka/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEventsService } from '../notification-events/notification-events.service.js';
import { ProposalsService } from '../proposals/proposals.service.js';
import { IdentityClient } from '../identity/identity-client.js';

const details = { actividad: { include: { propuesta: { select: { titulo: true } } } } } as const;
type RequestRow = Prisma.ReasignacionActividadGetPayload<{ include: typeof details }>;

@Injectable()
export class ReassignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
    private readonly proposals: ProposalsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationEventsService,
    private readonly identity: IdentityClient,
  ) {}

  async panel(session: SesionActual | undefined, id: string): Promise<PanelReasignacion> {
    this.access.assertAdmin(await this.proposals.getCurrentSession(session));
    const activity = await this.prisma.client.actividad.findUnique({
      where: { id_actividad: id },
      include: { organizador_actual: { select: { estado: true } } },
    });
    if (!activity) throw new NotFoundException('La actividad no existe.');
    const request = await this.prisma.client.reasignacionActividad.findFirst({
      where: { id_actividad: id },
      orderBy: [{ creada_en: 'desc' }, { id_reasignacion: 'desc' }],
      include: details,
    });
    const pending = request?.estado === 'pendiente' || request?.estado === 'aceptada';
    const ownerState = this.identity.enabled() && activity.estado === 'publicada'
      ? await this.identity.accountState(activity.id_organizador_actual) : activity.organizador_actual.estado;
    const eligible = activity.estado === 'publicada' && ownerState === 'suspendido' && !pending;
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 18);
    const candidates = eligible ? await this.prisma.client.usuario.findMany({
      where: {
        id_usuario: { not: activity.id_organizador_actual },
        estado: 'activo',
        perfil_completo: true,
        correo_verificado: true,
        estrellas: { gt: 2.5 },
        persona: { fecha_nacimiento: { lte: new Date(date.toISOString().slice(0, 10)) } },
      },
      orderBy: [{ persona: { nombres: 'asc' } }, { id_usuario: 'asc' }],
      take: 100,
      select: { id_usuario: true, persona: { select: { nombres: true, apellidos: true } } },
    }) : [];
    return {
      solicitud: request ? this.view(request) : null,
      candidatos: candidates.map(({ id_usuario, persona }) => ({
        id_usuario,
        nombre: [persona.nombres, persona.apellidos].filter(Boolean).join(' ') || id_usuario,
      })),
      admite_solicitud: eligible,
      motivo_no_disponible: eligible ? undefined : activity.estado !== 'publicada'
        ? 'La actividad ya no está publicada.' : pending
          ? 'Ya hay una solicitud de reasignación en curso.' : ownerState === 'activo'
            ? 'El organizador actual tiene una cuenta activa.' : 'El organizador aún no está vinculado en Identidad.',
    };
  }

  async mine(session: SesionActual | undefined): Promise<SolicitudReasignacion[]> {
    const actual = await this.proposals.getCurrentSession(session);
    this.access.assertActive(actual);
    const requests = await this.prisma.client.reasignacionActividad.findMany({
      where: { id_candidato: actual.id_usuario },
      include: details,
      orderBy: [{ creada_en: 'desc' }, { id_reasignacion: 'desc' }],
      take: 100,
    });
    return requests.map((request) => this.view(request));
  }

  async propose(session: SesionActual | undefined, id: string, candidate: string, reason: string) {
    this.access.assertAdmin(session);
    const actor = session.id_usuario;
    return this.prisma.client.$transaction(async (tx) => {
      await this.lockActivity(tx, id);
      const activity = await tx.actividad.findUnique({ where: { id_actividad: id } });
      if (!activity) throw new NotFoundException('La actividad no existe.');
      await this.lockAccounts(tx, [actor, candidate, activity.id_organizador_actual]);
      this.access.assertAdmin(await this.proposals.getCurrentSession(session, tx));
      await this.assertReplaceable(tx, activity);
      if (candidate === activity.id_organizador_actual) {
        throw new ConflictException('El candidato ya organiza esta actividad.');
      }
      await this.assertCandidate(tx, candidate);
      const existing = await tx.reasignacionActividad.findFirst({
        where: { id_actividad: id, estado: { in: ['pendiente', 'aceptada'] } },
        include: details,
      });
      if (existing) {
        if (existing.id_candidato === candidate && existing.motivo === reason) return this.view(existing);
        throw new ConflictException('Ya hay una solicitud de reasignación en curso.');
      }
      const created = await tx.reasignacionActividad.create({
        data: {
          id_actividad: id,
          id_organizador_previo: activity.id_organizador_actual,
          id_candidato: candidate,
          id_solicitante: actor,
          motivo: reason,
        },
        include: details,
      });
      await this.record(tx, created, actor, null);
      await this.notify(tx, created, candidate, 'Solicitud de reasignación', 'Revisa la solicitud en Mis reasignaciones.');
      return this.view(created);
    });
  }

  async respond(session: SesionActual | undefined, id: string, acceptance: boolean) {
    this.access.assertActive(session);
    return this.prisma.client.$transaction(async (tx) => {
      const request = await this.lockRequest(tx, id);
      if (request.id_candidato !== session.id_usuario) {
        throw new ForbiddenException('Solo la persona propuesta puede responder.');
      }
      await this.lockAccounts(tx, [session.id_usuario, request.id_organizador_previo]);
      const actual = await this.proposals.getCurrentSession(session, tx);
      this.access.assertActive(actual);
      const status = acceptance ? 'aceptada' : 'rechazada';
      if (request.estado === status) return this.view(request);
      if (request.estado !== 'pendiente') throw new ConflictException('La solicitud ya fue respondida.');
      if (acceptance) {
        await this.assertReplaceable(tx, request.actividad, request.id_organizador_previo);
        await this.assertCandidate(tx, actual.id_usuario);
      }
      const updated = await tx.reasignacionActividad.update({
        where: { id_reasignacion: id },
        data: { estado: status, respondida_en: new Date() },
        include: details,
      });
      await this.record(tx, updated, actual.id_usuario, request.estado);
      await this.notify(tx, updated, request.id_solicitante, 'Respuesta a reasignación',
        acceptance ? 'El candidato aceptó. Puedes aplicar la reasignación.' : 'El candidato rechazó la solicitud.');
      return this.view(updated);
    });
  }

  async execute(session: SesionActual | undefined, id: string) {
    this.access.assertAdmin(session);
    return this.prisma.client.$transaction(async (tx) => {
      const request = await this.lockRequest(tx, id);
      await this.lockAccounts(tx, [session.id_usuario, request.id_candidato, request.id_organizador_previo]);
      const actual = await this.proposals.getCurrentSession(session, tx);
      this.access.assertAdmin(actual);
      if (request.estado === 'aplicada') return this.view(request);
      if (request.estado !== 'aceptada') throw new ConflictException('El candidato debe aceptar antes de aplicar la reasignación.');
      await this.assertReplaceable(tx, request.actividad, request.id_organizador_previo);
      await this.assertCandidate(tx, request.id_candidato);
      await tx.actividad.update({
        where: { id_actividad: request.id_actividad },
        data: { id_organizador_actual: request.id_candidato },
      });
      const updated = await tx.reasignacionActividad.update({
        where: { id_reasignacion: id },
        data: { estado: 'aplicada', aplicada_en: new Date() },
        include: details,
      });
      await this.record(tx, updated, actual.id_usuario, request.estado);
      await this.notify(tx, updated, request.id_candidato, 'Reasignación aplicada', 'Ya eres responsable de esta actividad.');
      await this.notify(tx, updated, request.id_organizador_previo, 'Organizador reasignado', 'La actividad tiene un nuevo organizador.');
      return this.view(updated);
    });
  }

  private async lockActivity(tx: Prisma.TransactionClient, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${id}::uuid FOR UPDATE`;
  }

  private async lockAccounts(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
    const values = Prisma.join([...new Set(ids)].map((id) => Prisma.sql`${id}::uuid`));
    await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario IN (${values})
      ORDER BY id_usuario FOR NO KEY UPDATE`;
  }

  private async lockRequest(tx: Prisma.TransactionClient, id: string): Promise<RequestRow> {
    const initial = await tx.reasignacionActividad.findUnique({
      where: { id_reasignacion: id }, select: { id_actividad: true },
    });
    if (!initial) throw new NotFoundException('La solicitud no existe.');
    await this.lockActivity(tx, initial.id_actividad);
    return tx.reasignacionActividad.findUniqueOrThrow({ where: { id_reasignacion: id }, include: details });
  }

  private async assertReplaceable(
    tx: Prisma.TransactionClient,
    activity: { estado: string; id_organizador_actual: string },
    original = activity.id_organizador_actual,
  ): Promise<void> {
    const owner = await tx.usuario.findUnique({
      where: { id_usuario: activity.id_organizador_actual }, select: { estado: true },
    });
    const state = this.identity.enabled() ? await this.identity.accountState(original) : owner?.estado;
    if (activity.estado !== 'publicada' || activity.id_organizador_actual !== original || state !== 'suspendido') {
      throw new ConflictException('La actividad ya no está publicada con el organizador suspendido de la solicitud.');
    }
  }

  private async assertCandidate(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const exists = await tx.usuario.count({ where: { id_usuario: id } });
    if (!exists) throw new NotFoundException('La persona propuesta no existe.');
    const local = await this.proposals.getAccountSession(id, tx);
    const state = this.identity.enabled() ? await this.identity.accountState(id) : local.estado;
    if (state !== 'activo') throw new ForbiddenException('La cuenta candidata no está activa.');
    this.access.assertCanPropose({ ...local, estado: state });
  }

  private async record(tx: Prisma.TransactionClient, row: RequestRow, actor: string, prior: string | null) {
    await this.audit.record({
      id_actor: actor,
      entidad_afectada: 'actividad',
      identificador_afectado: row.id_actividad,
      accion: `reasignacion_${row.estado}`,
      estado_anterior: prior ?? undefined,
      estado_nuevo: row.estado,
      motivo: row.motivo,
      metadatos_json: {
        id_reasignacion: row.id_reasignacion,
        id_organizador_previo: row.id_organizador_previo,
        id_candidato: row.id_candidato,
      },
      evento_clave: `reasignacion:${row.id_reasignacion}:${row.estado}`,
    }, tx);
  }

  private async notify(tx: Prisma.TransactionClient, row: RequestRow, recipient: string, title: string, message: string) {
    await this.notifications.enqueue({
      evento_clave: `reasignacion:${row.id_reasignacion}:${row.estado}:${recipient}`,
      tipo_evento: `reasignacion_${row.estado}`,
      id_destinatario: recipient,
      id_actividad: row.id_actividad,
      titulo: title,
      mensaje: message,
      ocurrido_en: new Date().toISOString(),
    }, tx);
  }

  private view(row: RequestRow): SolicitudReasignacion {
    return {
      id_reasignacion: row.id_reasignacion,
      id_actividad: row.id_actividad,
      id_candidato: row.id_candidato,
      titulo: row.actividad.propuesta.titulo,
      estado: row.estado,
      motivo: row.motivo,
    };
  }
}
