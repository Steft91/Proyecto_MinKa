import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { CodigoQrTemporal, ExcepcionAsistencia, HitoQrAsistencia, PanelAsistencia, ResultadoEscaneoAsistencia, ResultadoFinalizacion, SesionActual } from '@minka/contracts';
import { PrismaService } from '../../database/prisma.service.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RegistrationClient } from '../registration-gateway/registration-client.js';
import { ReputationClient } from '../reputation/reputation-client.js';
import { FinalizeAttendanceDto, IssueQrAttendanceDto, ReportAttendanceExceptionDto, ResolveAttendanceExceptionDto, ScanQrAttendanceDto } from './attendance.dto.js';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
    private readonly audit: AuditService,
    private readonly registrations: RegistrationClient,
    private readonly reputation: ReputationClient,
  ) {}

  async panel(session: SesionActual | undefined, activityId: string): Promise<PanelAsistencia> {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertManager(actor, activity.id_organizador_actual);
    const [attendanceSession, roster] = await Promise.all([
      this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } }),
      this.registrations.attendanceRoster(activityId),
    ]);
    const [people, events, qrMarks] = await Promise.all([
      this.prisma.client.usuario.findMany({
        where: { id_usuario: { in: roster.map((entry) => entry.id_usuario) } },
        select: { id_usuario: true, persona: { select: { nombres: true, apellidos: true } } },
      }),
      this.prisma.client.excepcionAsistencia.findMany({
        where: { id_actividad: activityId },
        orderBy: { reportada_en: 'desc' },
      }),
      this.prisma.client.registroQrAsistencia.findMany({ where: { id_actividad: activityId } }),
    ]);
    const names = new Map(people.map((person) => [
      person.id_usuario,
      [person.persona.nombres, person.persona.apellidos].filter(Boolean).join(' ').trim(),
    ]));
    const start = this.activityTime(activity.contenido_aprobado_json, 'inicio_previsto', activity.propuesta.inicio_previsto);
    const end = this.activityTime(activity.contenido_aprobado_json, 'fin_previsto', activity.propuesta.fin_previsto);
    const now = Date.now();
    const isOwner = actor.id_usuario === activity.id_organizador_actual;
    return {
      id_actividad: activityId,
      titulo: this.activityTitle(activity.contenido_aprobado_json, activity.propuesta.titulo),
      inicio_previsto: start.toISOString(),
      fin_previsto: end.toISOString(),
      sesion: attendanceSession ? {
        abierta_en: attendanceSession.abierta_en.toISOString(),
        cerrada_en: attendanceSession.cerrada_en?.toISOString() ?? null,
      } : null,
      puede_iniciar: isOwner && !attendanceSession && now >= start.getTime() && now < end.getTime(),
      puede_cerrar: isOwner && !!attendanceSession && now >= end.getTime(),
      participantes: roster.map((entry) => {
        const eventsForUser = events.filter((event) => event.id_usuario === entry.id_usuario);
        const stateFor = (milestone: 'entrada' | 'salida') =>
          qrMarks.some((mark) => mark.id_usuario === entry.id_usuario && mark.hito === milestone)
            ? 'confirmada_qr'
            : eventsForUser.find((event) => event.hito === milestone)?.estado ?? 'sin_registro';
        return {
          id_usuario: entry.id_usuario,
          nombre: names.get(entry.id_usuario) || `Participante ${entry.id_usuario.slice(0, 8)}`,
          estado_inscripcion: entry.estado,
          entrada: stateFor('entrada'),
          salida: stateFor('salida'),
          resultado_finalizacion: eventsForUser.find((event) => event.hito === 'finalizacion')?.resultado_finalizacion ?? null,
          estado_finalizacion: eventsForUser.find((event) => event.hito === 'finalizacion')?.estado ?? null,
        };
      }),
      puede_finalizar: isOwner && !!attendanceSession && !attendanceSession.cerrada_en,
    };
  }

  async open(session: SesionActual | undefined, activityId: string) {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertOwner(actor, activity.id_organizador_actual);
    if (activity.estado !== 'publicada') throw new ConflictException({ codigo: 'ACTIVIDAD_NO_PUBLICADA', mensaje: 'Solo se puede iniciar una actividad publicada.' });
    const startsAt = this.activityTime(activity.contenido_aprobado_json, 'inicio_previsto', activity.propuesta.inicio_previsto);
    const endsAt = this.activityTime(activity.contenido_aprobado_json, 'fin_previsto', activity.propuesta.fin_previsto);
    const now = new Date();
    if (now < startsAt || now >= endsAt) {
      throw new BadRequestException({ codigo: 'FUERA_DEL_HORARIO', mensaje: 'El registro de asistencia se abre durante el horario previsto de la actividad.' });
    }
    const existing = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
    if (existing) {
      if (existing.cerrada_en) throw new ConflictException({ codigo: 'ASISTENCIA_CERRADA', mensaje: 'El registro de asistencia ya fue cerrado.' });
      return existing;
    }
    const created = await this.prisma.client.sesionAsistencia.create({
      data: { id_actividad: activityId, abierta_por: actor.id_usuario },
    });
    await this.audit.record({
      id_actor: actor.id_usuario,
      entidad_afectada: 'actividad',
      identificador_afectado: activityId,
      accion: 'asistencia_abierta',
      estado_nuevo: 'abierta',
      motivo: 'El organizador abrió el registro de asistencia.',
      evento_clave: `attendance:${activityId}:opened`,
    });
    return created;
  }

  async issueQr(
    session: SesionActual | undefined,
    activityId: string,
    input: IssueQrAttendanceDto,
  ): Promise<CodigoQrTemporal> {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertOwner(actor, activity.id_organizador_actual);
    const startsAt = this.activityTime(activity.contenido_aprobado_json, 'inicio_previsto', activity.propuesta.inicio_previsto);
    const endsAt = this.activityTime(activity.contenido_aprobado_json, 'fin_previsto', activity.propuesta.fin_previsto);
    const now = new Date();
    if (activity.estado !== 'publicada' || now < startsAt || now >= endsAt) {
      throw new ConflictException({ codigo: 'QR_FUERA_DEL_HORARIO', mensaje: 'El QR solo puede emitirse durante el horario de la actividad.' });
    }
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
    if (!attendanceSession || attendanceSession.cerrada_en) {
      throw new ConflictException({ codigo: 'ASISTENCIA_NO_ABIERTA', mensaje: 'Abre el registro de asistencia antes de generar un QR.' });
    }
    if (input.hito === 'salida') {
      const confirmedEntry = await this.prisma.client.registroQrAsistencia.findFirst({
        where: { id_actividad: activityId, hito: 'entrada' }, select: { id_registro: true },
      });
      const exceptionalEntry = await this.prisma.client.excepcionAsistencia.findFirst({
        where: { id_actividad: activityId, hito: 'entrada', estado: { in: ['pendiente', 'aprobada'] } },
        select: { id_excepcion: true },
      });
      if (!confirmedEntry && !exceptionalEntry) {
        throw new ConflictException({ codigo: 'ENTRADA_REQUERIDA', mensaje: 'Registra una entrada antes de habilitar el QR de salida.' });
      }
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Math.min(now.getTime() + 5 * 60_000, endsAt.getTime()));
    await this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
      await tx.codigoQrAsistencia.updateMany({
        where: { id_actividad: activityId, hito: input.hito, revocado_en: null },
        data: { revocado_en: now },
      });
      await tx.codigoQrAsistencia.create({
        data: {
          id_actividad: activityId,
          hito: input.hito,
          token_hash: tokenHash,
          emitido_por: actor.id_usuario,
          vence_en: expiresAt,
        },
      });
      await this.audit.record({
        id_actor: actor.id_usuario,
        entidad_afectada: 'actividad',
        identificador_afectado: activityId,
        accion: 'qr_asistencia_emitido',
        estado_nuevo: input.hito,
        motivo: 'QR temporal de asistencia emitido; el token no se registra en auditoría.',
        metadatos_json: { hito: input.hito, vence_en: expiresAt.toISOString() },
        evento_clave: `attendance:${activityId}:qr:${input.hito}:${tokenHash.slice(0, 16)}`,
      }, tx);
    });
    return { token, hito: input.hito, vence_en: expiresAt.toISOString() };
  }

  async scanQr(
    session: SesionActual | undefined,
    activityId: string,
    input: ScanQrAttendanceDto,
  ): Promise<ResultadoEscaneoAsistencia> {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    const now = new Date();
    const startsAt = this.activityTime(activity.contenido_aprobado_json, 'inicio_previsto', activity.propuesta.inicio_previsto);
    const endsAt = this.activityTime(activity.contenido_aprobado_json, 'fin_previsto', activity.propuesta.fin_previsto);
    if (activity.estado !== 'publicada' || now < startsAt || now >= endsAt) {
      throw new ConflictException({ codigo: 'ASISTENCIA_FUERA_DEL_HORARIO', mensaje: 'El QR solo se acepta durante el horario previsto de la actividad.' });
    }
    const roster = await this.registrations.attendanceRoster(activityId);
    if (!roster.some((entry) => entry.id_usuario === actor.id_usuario)) {
      throw new ForbiddenException({ codigo: 'INSCRIPCION_NO_ACTIVA', mensaje: 'Necesitas una inscripción activa para registrar asistencia.' });
    }
    if (input.precision_m > 50) {
      throw new BadRequestException({ codigo: 'GPS_PRECISION_INSUFICIENTE', mensaje: 'La precisión del GPS debe ser de 50 metros o mejor.' });
    }
    const coords = this.activityCoordinates(activity.contenido_aprobado_json, Number(activity.propuesta.latitud_lugar), Number(activity.propuesta.longitud_lugar));
    const distance = this.distanceMeters(input.latitud, input.longitud, coords.latitud, coords.longitud);
    if (distance > 100) {
      throw new ForbiddenException({ codigo: 'FUERA_DEL_RADIO', mensaje: 'Debes estar a 100 metros o menos del lugar de la actividad.' });
    }
    const tokenHash = createHash('sha256').update(input.token).digest('hex');
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
        const attendanceSession = await tx.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
        if (!attendanceSession || attendanceSession.cerrada_en) {
          throw new ConflictException({ codigo: 'ASISTENCIA_NO_ABIERTA', mensaje: 'El registro de asistencia no está abierto.' });
        }
        const qr = await tx.codigoQrAsistencia.findFirst({
          where: { id_actividad: activityId, token_hash: tokenHash, revocado_en: null, vence_en: { gt: now } },
        });
        if (!qr) throw new ConflictException({ codigo: 'QR_INVALIDO_O_VENCIDO', mensaje: 'El QR no es válido o ya venció. Pide al organizador que genere otro.' });
        if (qr.hito === 'finalizacion') throw new ConflictException({ codigo: 'QR_HITO_INVALIDO', mensaje: 'El QR no corresponde a un hito de entrada o salida.' });
        const qrMilestone = qr.hito as HitoQrAsistencia;
        const existing = await tx.registroQrAsistencia.findUnique({
          where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: actor.id_usuario, hito: qrMilestone } },
        });
        const exception = await tx.excepcionAsistencia.findFirst({
          where: { id_actividad: activityId, id_usuario: actor.id_usuario, hito: qrMilestone, estado: { in: ['pendiente', 'aprobada'] } },
          select: { id_excepcion: true },
        });
        if (existing || exception) {
          throw new ConflictException({ codigo: 'HITO_YA_REGISTRADO', mensaje: `Tu ${qr.hito} ya fue registrada.` });
        }
        if (qrMilestone === 'salida') {
          const entry = await tx.registroQrAsistencia.findUnique({
            where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: actor.id_usuario, hito: 'entrada' } },
          });
          const exceptionEntry = await tx.excepcionAsistencia.findFirst({
            where: { id_actividad: activityId, id_usuario: actor.id_usuario, hito: 'entrada', estado: { in: ['pendiente', 'aprobada'] } },
            select: { id_excepcion: true },
          });
          if (!entry && !exceptionEntry) {
            throw new ConflictException({ codigo: 'ENTRADA_REQUERIDA', mensaje: 'Registra la entrada antes de marcar la salida.' });
          }
        }
        const mark = await tx.registroQrAsistencia.create({
          data: {
            id_actividad: activityId,
            id_usuario: actor.id_usuario,
            hito: qrMilestone,
            distancia_m: Number(distance.toFixed(2)),
            precision_m: Number(input.precision_m.toFixed(2)),
          },
        });
        await this.audit.record({
          id_actor: actor.id_usuario,
          entidad_afectada: 'actividad',
          identificador_afectado: activityId,
          accion: 'asistencia_qr_registrada',
          estado_nuevo: qrMilestone,
          motivo: 'Hito registrado con QR temporal y validación GPS.',
          metadatos_json: { id_usuario: actor.id_usuario, hito: qrMilestone, distancia_m: mark.distancia_m, precision_m: mark.precision_m },
          evento_clave: `attendance:${mark.id_registro}:qr-registered`,
        }, tx);
        return {
          id_registro: mark.id_registro,
          hito: qrMilestone,
          registrado_en: mark.registrado_en.toISOString(),
          distancia_m: mark.distancia_m,
          precision_m: mark.precision_m,
        };
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ codigo: 'HITO_YA_REGISTRADO', mensaje: 'Este hito ya fue registrado.' });
      }
      throw error;
    }
  }

  async reportException(
    session: SesionActual | undefined,
    activityId: string,
    input: ReportAttendanceExceptionDto,
  ) {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertOwner(actor, activity.id_organizador_actual);
    if (activity.estado !== 'publicada') throw new ConflictException({ codigo: 'ACTIVIDAD_NO_PUBLICADA', mensaje: 'Solo puedes reportar hitos de una actividad publicada.' });
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
    if (!attendanceSession || attendanceSession.cerrada_en) {
      throw new ConflictException({ codigo: 'ASISTENCIA_NO_ABIERTA', mensaje: 'Abre el registro de asistencia antes de reportar un hito.' });
    }
    const endsAt = this.activityTime(activity.contenido_aprobado_json, 'fin_previsto', activity.propuesta.fin_previsto);
    if (Date.now() > endsAt.getTime()) {
      throw new ConflictException({ codigo: 'FUERA_DEL_HORARIO', mensaje: 'El hito debe reportarse durante el horario previsto de la actividad.' });
    }
    if (!input.motivo.trim() || !input.testigo.trim() || !input.evidencia.trim()) {
      throw new BadRequestException({ codigo: 'EVIDENCIA_INCOMPLETA', mensaje: 'Completa motivo, testigo y evidencia.' });
    }
    const roster = await this.registrations.attendanceRoster(activityId);
    if (!roster.some((row) => row.id_usuario === input.id_usuario)) {
      throw new BadRequestException({ codigo: 'INSCRIPCION_NO_ACTIVA', mensaje: 'Solo puedes registrar participantes con una inscripción activa.' });
    }
    const [name, participant, qrMark] = await Promise.all([
      this.prisma.client.usuario.findUnique({ where: { id_usuario: input.id_usuario }, select: { persona: { select: { nombres: true, apellidos: true } } } }),
      this.prisma.client.excepcionAsistencia.findFirst({
        where: { id_actividad: activityId, id_usuario: input.id_usuario, hito: input.hito, estado: { in: ['pendiente', 'aprobada'] } },
        select: { id_excepcion: true },
      }),
      this.prisma.client.registroQrAsistencia.findUnique({
        where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: input.id_usuario, hito: input.hito } },
        select: { id_registro: true },
      }),
    ]);
    if (!name) throw new NotFoundException({ codigo: 'PARTICIPANTE_NO_ENCONTRADO', mensaje: 'La cuenta participante no está sincronizada con la API.' });
    if (participant || qrMark) throw new ConflictException({ codigo: 'HITO_YA_REPORTADO', mensaje: 'Este hito ya tiene un reporte pendiente o confirmado.' });
    if (input.hito === 'salida') {
      const [entryQr, entryException] = await Promise.all([
        this.prisma.client.registroQrAsistencia.findUnique({
          where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: input.id_usuario, hito: 'entrada' } },
          select: { id_registro: true },
        }),
        this.prisma.client.excepcionAsistencia.findFirst({
          where: { id_actividad: activityId, id_usuario: input.id_usuario, hito: 'entrada', estado: { in: ['pendiente', 'aprobada'] } },
          select: { id_excepcion: true },
        }),
      ]);
      if (!entryQr && !entryException) {
        throw new ConflictException({ codigo: 'ENTRADA_REQUERIDA', mensaje: 'Registra una entrada antes de reportar la salida.' });
      }
    }
    let created;
    try {
      created = await this.prisma.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
        const [existingException, existingQr] = await Promise.all([
          tx.excepcionAsistencia.findFirst({
            where: { id_actividad: activityId, id_usuario: input.id_usuario, hito: input.hito, estado: { in: ['pendiente', 'aprobada'] } },
            select: { id_excepcion: true },
          }),
          tx.registroQrAsistencia.findUnique({
            where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: input.id_usuario, hito: input.hito } },
            select: { id_registro: true },
          }),
        ]);
        if (existingException || existingQr) {
          throw new ConflictException({ codigo: 'HITO_YA_REPORTADO', mensaje: 'Este hito ya tiene un reporte pendiente o confirmado.' });
        }
        if (input.hito === 'salida') {
          const [entryQr, entryException] = await Promise.all([
            tx.registroQrAsistencia.findUnique({
              where: { id_actividad_id_usuario_hito: { id_actividad: activityId, id_usuario: input.id_usuario, hito: 'entrada' } },
              select: { id_registro: true },
            }),
            tx.excepcionAsistencia.findFirst({
              where: { id_actividad: activityId, id_usuario: input.id_usuario, hito: 'entrada', estado: { in: ['pendiente', 'aprobada'] } },
              select: { id_excepcion: true },
            }),
          ]);
          if (!entryQr && !entryException) {
            throw new ConflictException({ codigo: 'ENTRADA_REQUERIDA', mensaje: 'Registra una entrada antes de reportar la salida.' });
          }
        }
        const report = await tx.excepcionAsistencia.create({
          data: {
            id_actividad: activityId,
            id_usuario: input.id_usuario,
            hito: input.hito,
            motivo: input.motivo.trim(),
            testigo: input.testigo.trim(),
            evidencia: input.evidencia.trim(),
            reportada_por: actor.id_usuario,
          },
        });
        await this.audit.record({
          id_actor: actor.id_usuario,
          entidad_afectada: 'actividad',
          identificador_afectado: activityId,
          accion: 'asistencia_excepcional_reportada',
          estado_nuevo: 'pendiente',
          motivo: input.motivo.trim(),
          metadatos_json: { id_usuario: input.id_usuario, hito: input.hito, testigo: input.testigo.trim() },
          evento_clave: `attendance:${report.id_excepcion}:reported`,
        }, tx);
        return report;
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ codigo: 'HITO_YA_REPORTADO', mensaje: 'Este hito ya tiene un reporte pendiente o aprobado.' });
      }
      throw error;
    }
    const fullName = [name.persona.nombres, name.persona.apellidos].filter(Boolean).join(' ').trim();
    return this.toException(created, fullName || `Participante ${input.id_usuario.slice(0, 8)}`);
  }

  async pendingExceptions(session: SesionActual | undefined): Promise<ExcepcionAsistencia[]> {
    this.access.assertAdmin(session);
    const rows = await this.prisma.client.excepcionAsistencia.findMany({
      where: { estado: 'pendiente' },
      include: {
        participante: { select: { persona: { select: { nombres: true, apellidos: true } } } },
      },
      orderBy: [{ reportada_en: 'asc' }, { id_excepcion: 'asc' }],
    });
    const activities = await this.prisma.client.actividad.findMany({
      where: { id_actividad: { in: rows.map((row) => row.id_actividad) } },
      include: { propuesta: { select: { titulo: true } } },
    });
    const titles = new Map(activities.map((row) => [row.id_actividad, row.propuesta.titulo]));
    return rows.map((row) => this.toException(
      row,
      [row.participante.persona.nombres, row.participante.persona.apellidos].filter(Boolean).join(' ').trim() || `Participante ${row.id_usuario.slice(0, 8)}`,
      titles.get(row.id_actividad),
    ));
  }

  async exceptionHistory(session: SesionActual | undefined): Promise<ExcepcionAsistencia[]> {
    this.access.assertAdmin(session);
    const rows = await this.prisma.client.excepcionAsistencia.findMany({
      where: { estado: { in: ['aprobada', 'rechazada'] } },
      include: {
        participante: { select: { persona: { select: { nombres: true, apellidos: true } } } },
        revisor: { select: { persona: { select: { nombres: true, apellidos: true } } } },
      },
      orderBy: [{ resuelta_en: 'desc' }, { reportada_en: 'desc' }],
      take: 100,
    });
    const activities = await this.prisma.client.actividad.findMany({
      where: { id_actividad: { in: [...new Set(rows.map((row) => row.id_actividad))] } },
      include: { propuesta: { select: { titulo: true } } },
    });
    const titles = new Map(activities.map((row) => [row.id_actividad, row.propuesta.titulo]));
    return rows.map((row) => {
      const name = [row.participante.persona.nombres, row.participante.persona.apellidos].filter(Boolean).join(' ').trim();
      const reviewer = row.revisor ? [row.revisor.persona.nombres, row.revisor.persona.apellidos].filter(Boolean).join(' ').trim() : '';
      return {
        ...this.toException(row, name || `Participante ${row.id_usuario.slice(0, 8)}`, titles.get(row.id_actividad)),
        resuelta_en: row.resuelta_en?.toISOString() ?? null,
        nombre_revisor: reviewer || null,
      };
    });
  }

  async retryFinalizationSettlement(session: SesionActual | undefined, exceptionId: string) {
    this.access.assertAdmin(session);
    const report = await this.prisma.client.excepcionAsistencia.findUnique({ where: { id_excepcion: exceptionId } });
    if (!report) throw new NotFoundException({ codigo: 'EXCEPCION_NO_ENCONTRADA', mensaje: 'La excepción no existe.' });
    if (report.hito !== 'finalizacion' || report.estado !== 'aprobada') {
      throw new ConflictException({ codigo: 'FINALIZACION_NO_APROBADA', mensaje: 'Solo se puede reintentar la liquidación de un resultado de finalización aprobado.' });
    }
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: report.id_actividad } });
    if (!attendanceSession?.cerrada_en) throw new ConflictException({ codigo: 'ACTIVIDAD_NO_FINALIZADA', mensaje: 'La actividad aún no tiene un cierre registrado.' });
    return this.settleAttendance(report.id_actividad);
  }

  async resolveException(
    session: SesionActual | undefined,
    id: string,
    input: ResolveAttendanceExceptionDto,
  ) {
    this.access.assertAdmin(session);
    const actor = this.requireActor(session);
    if (!input.motivo.trim()) {
      throw new BadRequestException({ codigo: 'MOTIVO_REQUERIDO', mensaje: 'Explica la decisión administrativa.' });
    }
    const result = await this.prisma.client.excepcionAsistencia.updateMany({
      where: { id_excepcion: id, estado: 'pendiente' },
      data: {
        estado: input.decision,
        resuelta_por: actor.id_usuario,
        decision_motivo: input.motivo.trim(),
        resuelta_en: new Date(),
      },
    });
    const saved = await this.prisma.client.excepcionAsistencia.findUnique({ where: { id_excepcion: id } });
    if (!saved) throw new NotFoundException({ codigo: 'EXCEPCION_NO_ENCONTRADA', mensaje: 'La excepción no existe.' });
    if (!result.count && (saved.estado !== input.decision || saved.decision_motivo !== input.motivo.trim())) {
      throw new ConflictException({ codigo: 'EXCEPCION_RESUELTA', mensaje: 'La excepción ya fue resuelta con otra decisión.' });
    }
    await this.audit.record({
      id_actor: actor.id_usuario,
      entidad_afectada: 'actividad',
      identificador_afectado: saved.id_actividad,
      accion: 'asistencia_excepcional_resuelta',
      estado_anterior: 'pendiente',
      estado_nuevo: input.decision,
      motivo: input.motivo.trim(),
      metadatos_json: { id_excepcion: id, id_usuario: saved.id_usuario, hito: saved.hito },
      evento_clave: `attendance:${id}:resolved`,
    });
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: saved.id_actividad } });
    if (attendanceSession?.cerrada_en) await this.settleAttendance(saved.id_actividad);
    return saved;
  }

  async close(session: SesionActual | undefined, activityId: string) {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertOwner(actor, activity.id_organizador_actual);
    if (activity.estado === 'cancelada') throw new ConflictException({ codigo: 'ACTIVIDAD_CANCELADA', mensaje: 'No se puede cerrar asistencia de una actividad cancelada.' });
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
    if (!attendanceSession) throw new ConflictException({ codigo: 'ASISTENCIA_NO_ABIERTA', mensaje: 'No hay un registro abierto para cerrar.' });
    if (!attendanceSession.cerrada_en) throw new ConflictException({ codigo: 'REPORTE_FINALIZACION_REQUERIDO', mensaje: 'Envía el reporte de finalización para cerrar la actividad y registrar el resultado de cada participante.' });
    const settlement = await this.settleAttendance(activityId);
    return { id_actividad: activityId, cerrada: true, ...settlement };
  }

  async finalizeEarly(session: SesionActual | undefined, activityId: string, input: FinalizeAttendanceDto) {
    const activity = await this.activity(activityId);
    const actor = this.requireActor(session);
    this.assertOwner(actor, activity.id_organizador_actual);
    if (activity.estado !== 'publicada') throw new ConflictException({ codigo: 'ACTIVIDAD_NO_PUBLICADA', mensaje: 'Solo se puede reportar una actividad publicada.' });
    const attendanceSession = await this.prisma.client.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
    if (!attendanceSession || attendanceSession.cerrada_en) throw new ConflictException({ codigo: 'ASISTENCIA_NO_ABIERTA', mensaje: 'Abre el registro antes de finalizar la actividad.' });
    const roster = await this.registrations.attendanceRoster(activityId);
    const rosterIds = new Set(roster.map((person) => person.id_usuario));
    if (input.resultados.length !== roster.length || input.resultados.some((item) => !rosterIds.has(item.id_usuario))) {
      throw new BadRequestException({ codigo: 'REPORTE_INCOMPLETO', mensaje: 'El reporte debe incluir exactamente a cada participante inscrito.' });
    }
    const [marks, previousReports] = await Promise.all([
      this.prisma.client.registroQrAsistencia.findMany({ where: { id_actividad: activityId } }),
      this.prisma.client.excepcionAsistencia.findMany({ where: { id_actividad: activityId }, orderBy: { reportada_en: 'desc' } }),
    ]);
    const entryIsConfirmed = (userId: string) => marks.some((mark) => mark.id_usuario === userId && mark.hito === 'entrada') ||
      previousReports.some((report) => report.id_usuario === userId && report.hito === 'entrada' && report.estado === 'aprobada');
    for (const item of input.resultados) {
      const hasPendingAttendanceIssue = previousReports.some((report) => report.id_usuario === item.id_usuario &&
        report.hito !== 'finalizacion' && report.estado === 'pendiente');
      const hasAnyPresence = marks.some((mark) => mark.id_usuario === item.id_usuario) ||
        previousReports.some((report) => report.id_usuario === item.id_usuario && report.hito !== 'finalizacion' && report.estado === 'aprobada');
      if (hasPendingAttendanceIssue) throw new ConflictException({ codigo: 'ASISTENCIA_PENDIENTE', mensaje: 'Resuelve las evidencias de asistencia pendientes antes de enviar la finalización.' });
      if ((item.resultado === 'participacion_completa' || item.resultado === 'asistencia_sin_actividad') && !entryIsConfirmed(item.id_usuario)) {
        throw new ConflictException({ codigo: 'ENTRADA_REQUERIDA', mensaje: 'Solo puedes reportar asistencia o participación para quien tenga una entrada confirmada.' });
      }
      if (item.resultado === 'participacion_completa' && !(
        marks.some((mark) => mark.id_usuario === item.id_usuario && mark.hito === 'salida') ||
        previousReports.some((report) => report.id_usuario === item.id_usuario && report.hito === 'salida' && report.estado === 'aprobada')
      )) throw new ConflictException({ codigo: 'SALIDA_REQUERIDA', mensaje: 'La participación completada requiere entrada y salida confirmadas.' });
      if (item.resultado === 'inasistencia_confirmada' && hasAnyPresence) {
        throw new ConflictException({ codigo: 'PRESENCIA_REGISTRADA', mensaje: 'No se puede reportar inasistencia si existe una marca de presencia.' });
      }
    }
    const now = new Date();
    try {
      await this.prisma.client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id_actividad FROM actividad WHERE id_actividad = ${activityId}::uuid FOR UPDATE`;
        const currentSession = await tx.sesionAsistencia.findUnique({ where: { id_actividad: activityId } });
        if (!currentSession || currentSession.cerrada_en) throw new ConflictException({ codigo: 'ASISTENCIA_CERRADA', mensaje: 'El registro ya fue finalizado.' });
        for (const item of input.resultados) {
          await tx.excepcionAsistencia.create({
            data: {
              id_actividad: activityId,
              id_usuario: item.id_usuario,
              hito: 'finalizacion',
              resultado_finalizacion: item.resultado,
              motivo: `Reporte de finalización: ${item.resultado}`,
              testigo: input.testigo.trim(),
              evidencia: input.evidencia_grupal.trim(),
              reportada_por: actor.id_usuario,
            },
          });
        }
        await tx.sesionAsistencia.update({ where: { id_actividad: activityId }, data: { cerrada_en: now } });
        await tx.codigoQrAsistencia.updateMany({ where: { id_actividad: activityId, revocado_en: null }, data: { revocado_en: now } });
        await tx.actividad.updateMany({ where: { id_actividad: activityId, estado: 'publicada' }, data: { estado: 'finalizada', finalizada_en: now } });
        await this.audit.record({
          id_actor: actor.id_usuario,
          entidad_afectada: 'actividad',
          identificador_afectado: activityId,
          accion: 'finalizacion_actividad_reportada',
          estado_anterior: 'publicada',
          estado_nuevo: 'finalizada',
          motivo: input.evidencia_grupal.trim(),
          metadatos_json: { testigo: input.testigo.trim(), participantes: input.resultados.length },
          evento_clave: `attendance:${activityId}:finalization:${now.getTime()}`,
        }, tx);
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ codigo: 'REPORTE_YA_ENVIADO', mensaje: 'Ya existe un reporte de finalización para este participante.' });
      }
      throw error;
    }
    const settlement = await this.settleAttendance(activityId);
    return { id_actividad: activityId, finalizada: true, revision_pendiente: input.resultados.length, ...settlement };
  }

  private async settleAttendance(activityId: string) {
    const [roster, events, qrMarks] = await Promise.all([
      this.registrations.attendanceRoster(activityId),
      this.prisma.client.excepcionAsistencia.findMany({
        where: { id_actividad: activityId }, orderBy: { reportada_en: 'desc' },
      }),
      this.prisma.client.registroQrAsistencia.findMany({ where: { id_actividad: activityId } }),
    ]);
    let completed = 0;
    let absent = 0;
    let pending = 0;
    for (const attendee of roster) {
      const records = events.filter((event) => event.id_usuario === attendee.id_usuario);
      if (records.some((event) => event.estado === 'pendiente')) { pending++; continue; }
      const finalization = records.find((event) => event.hito === 'finalizacion');
      if (finalization) {
        if (finalization.estado !== 'aprobada') continue;
        const outcome = finalization.resultado_finalizacion as ResultadoFinalizacion | null;
        if (outcome === 'participacion_completa') {
          await this.reputation.apply({ id_usuario: attendee.id_usuario, evento_clave: `attendance:${activityId}:${attendee.id_usuario}:participation`, tipo: 'participacion', puntos_delta: 10, estrellas_delta_tenths: 5 });
          completed++;
        } else if (outcome === 'asistencia_sin_actividad') {
          await this.reputation.apply({ id_usuario: attendee.id_usuario, evento_clave: `attendance:${activityId}:${attendee.id_usuario}:no-activity`, tipo: 'asistencia_sin_actividad', puntos_delta: -2, estrellas_delta_tenths: 0 });
        } else if (outcome === 'inasistencia_confirmada') {
          await this.reputation.apply({ id_usuario: attendee.id_usuario, evento_clave: `attendance:${activityId}:${attendee.id_usuario}:absence`, tipo: 'inasistencia', puntos_delta: -5, estrellas_delta_tenths: -10 });
          absent++;
        }
        continue;
      }
      const latest = (hito: 'entrada' | 'salida') => qrMarks.some((mark) =>
        mark.id_usuario === attendee.id_usuario && mark.hito === hito)
        ? 'aprobada'
        : records.find((event) => event.hito === hito)?.estado;
      const entry = latest('entrada');
      const exit = latest('salida');
      if (entry === 'aprobada' && exit === 'aprobada') {
        await this.reputation.apply({
          id_usuario: attendee.id_usuario,
          evento_clave: `attendance:${activityId}:${attendee.id_usuario}:participation`,
          tipo: 'participacion',
          puntos_delta: 10,
          estrellas_delta_tenths: 5,
        });
        completed++;
      } else if (entry !== 'aprobada' && exit !== 'aprobada') {
        await this.reputation.apply({
          id_usuario: attendee.id_usuario,
          evento_clave: `attendance:${activityId}:${attendee.id_usuario}:absence`,
          tipo: 'inasistencia',
          puntos_delta: -5,
          estrellas_delta_tenths: -10,
        });
        absent++;
      }
    }
    return { participaciones_completas: completed, inasistencias: absent, incidencias_pendientes: pending };
  }

  private async activity(id: string) {
    const row = await this.prisma.client.actividad.findUnique({
      where: { id_actividad: id },
      include: { propuesta: { select: { titulo: true, inicio_previsto: true, fin_previsto: true, latitud_lugar: true, longitud_lugar: true } } },
    });
    if (!row) throw new NotFoundException({ codigo: 'ACTIVIDAD_NO_ENCONTRADA', mensaje: 'La actividad no existe.' });
    return row;
  }

  private requireActor(session?: SesionActual): SesionActual {
    this.access.assertActive(session);
    return session;
  }

  private assertManager(session: SesionActual, organizerId: string) {
    if (session.id_usuario !== organizerId && !session.roles.includes('administrador')) {
      throw new ForbiddenException({ codigo: 'ACTIVIDAD_AJENA', mensaje: 'Solo el organizador o la administración puede consultar esta asistencia.' });
    }
  }

  private assertOwner(session: SesionActual, organizerId: string) {
    if (session.id_usuario !== organizerId) {
      throw new ForbiddenException({ codigo: 'ORGANIZADOR_REQUERIDO', mensaje: 'Solo el organizador actual puede abrir el registro y reportar evidencias.' });
    }
  }

  private activityTime(snapshot: unknown, field: 'inicio_previsto' | 'fin_previsto', fallback: Date): Date {
    const value = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? (snapshot as Record<string, unknown>)[field] : null;
    const parsed = typeof value === 'string' ? new Date(value) : fallback;
    return Number.isNaN(parsed.getTime()) ? fallback : parsed;
  }

  private activityTitle(snapshot: unknown, fallback: string): string {
    if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) &&
      typeof (snapshot as Record<string, unknown>).titulo === 'string') {
      return (snapshot as Record<string, string>).titulo;
    }
    return fallback;
  }

  private activityCoordinates(snapshot: unknown, latitudeFallback: number, longitudeFallback: number) {
    const values = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot as Record<string, unknown> : {};
    const latitud = Number(values.latitud_lugar ?? latitudeFallback);
    const longitud = Number(values.longitud_lugar ?? longitudeFallback);
    if (!Number.isFinite(latitud) || !Number.isFinite(longitud) || Math.abs(latitud) > 90 || Math.abs(longitud) > 180) {
      throw new ConflictException({ codigo: 'UBICACION_NO_DISPONIBLE', mensaje: 'La actividad no tiene coordenadas válidas para validar GPS.' });
    }
    return { latitud, longitud };
  }

  private distanceMeters(latitudeA: number, longitudeA: number, latitudeB: number, longitudeB: number) {
    const radians = (degrees: number) => degrees * Math.PI / 180;
    const deltaLatitude = radians(latitudeB - latitudeA);
    const deltaLongitude = radians(longitudeB - longitudeA);
    const a = Math.sin(deltaLatitude / 2) ** 2 +
      Math.cos(radians(latitudeA)) * Math.cos(radians(latitudeB)) * Math.sin(deltaLongitude / 2) ** 2;
    return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private toException(row: {
    id_excepcion: string;
    id_actividad: string;
    id_usuario: string;
    hito: 'entrada' | 'salida' | 'finalizacion';
    resultado_finalizacion?: ResultadoFinalizacion | null;
    estado: 'pendiente' | 'aprobada' | 'rechazada';
    motivo: string;
    testigo: string;
    evidencia: string;
    reportada_en: Date;
    decision_motivo: string | null;
    resuelta_en?: Date | null;
  }, nombre: string, titulo = 'Actividad'): ExcepcionAsistencia {
    return {
      id_excepcion: row.id_excepcion,
      id_actividad: row.id_actividad,
      id_usuario: row.id_usuario,
      nombre_participante: nombre,
      titulo_actividad: titulo,
      hito: row.hito,
      estado: row.estado,
      motivo: row.motivo,
      testigo: row.testigo,
      evidencia: row.evidencia,
      reportada_en: row.reportada_en.toISOString(),
      decision_motivo: row.decision_motivo,
      resuelta_en: row.resuelta_en?.toISOString() ?? null,
      resultado_finalizacion: row.resultado_finalizacion ?? null,
    };
  }
}
