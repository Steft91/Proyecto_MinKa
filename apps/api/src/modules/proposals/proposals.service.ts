import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';
import type {
  AccionHistorialPropuesta,
  CrearPropuesta,
  EditarPropuesta,
  ElegibilidadPropuesta,
  EventoHistorialPropuesta,
  PropuestaEvaluable,
  PropuestaPropia,
  SesionActual,
} from '@minka/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { EstadoPropuesta } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { CreateProposalDto } from './create-proposal.dto.js';
import { NeighborhoodService } from './neighborhood.service.js';
import { AuditService } from '../audit/audit.service.js';

type ProposalRow = Prisma.PropuestaGetPayload<{ include: { categoria: true } }>;

const historyActions: AccionHistorialPropuesta[] = [
  'propuesta_creada',
  'propuesta_editada',
  'evaluacion_aplicada',
  'evaluacion_derivada',
  'revision_administrativa',
];

function historyState(value: string | null): EstadoPropuesta | null {
  return Object.values(EstadoPropuesta).find((state) => state === value) ?? null;
}

function recordedVersion(metadata: Prisma.JsonValue): number | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const version = metadata.version_propuesta;
  return typeof version === 'number' && Number.isSafeInteger(version) && version > 0 ? version : null;
}

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
    private readonly neighborhood: NeighborhoodService,
    private readonly audit: AuditService,
  ) {}

  async eligibility(sesion?: SesionActual): Promise<ElegibilidadPropuesta> {
    const actual = await this.loadCurrentSession(
      this.prisma.client,
      this.requireSession(sesion),
    );
    try {
      this.access.assertCanPropose(actual);
      return { puede_proponer: true, motivo: null };
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      const body = error.getResponse() as { mensaje: string };
      return { puede_proponer: false, motivo: body.mensaje };
    }
  }

  async create(
    sesion: SesionActual | undefined,
    body: CreateProposalDto,
    clave?: string,
  ): Promise<PropuestaPropia> {
    const identity = this.requireSession(sesion);
    if (clave && !isUUID(clave))
      throw new BadRequestException({
        codigo: 'CLAVE_INVALIDA',
        mensaje: 'La clave de creación debe ser un UUID.',
      });
    const normalized = this.normalizeContent(body);
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${identity.id_usuario}::uuid FOR UPDATE`;
      const actual = await this.loadCurrentSession(tx, identity);
      this.access.assertCanPropose(actual);
      return this.createLocked(tx, actual, normalized, clave);
    });
  }

  async createLinked(
    tx: Prisma.TransactionClient,
    actual: SesionActual,
    content: CrearPropuesta,
    link: { proposalId: string; reason: string },
    key: string,
  ): Promise<PropuestaPropia> {
    this.access.assertCanPropose(actual);
    return this.createLocked(tx, actual, this.normalizeContent(content), key, link);
  }

  private async createLocked(
    tx: Prisma.TransactionClient,
    actual: SesionActual,
    normalized: CrearPropuesta,
    clave?: string,
    link?: { proposalId: string; reason: string },
  ): Promise<PropuestaPropia> {
    if (clave) {
      const previous = await tx.propuesta.findUnique({
        where: {
          id_proponente_clave_creacion: {
            id_proponente: actual.id_usuario,
            clave_creacion: clave,
          },
        },
        include: {
          categoria: true,
          solicitudes_evaluacion: { where: { version_propuesta: 1 } },
        },
      });
      if (previous) {
        const original =
          previous.solicitudes_evaluacion[0]?.contenido_json ??
          this.toEvaluable(previous);
        if (
          previous.id_propuesta_origen !== (link?.proposalId ?? null) ||
          !Object.entries(normalized).every(
            ([key, value]) =>
              (original as Record<string, unknown>)[key] === value,
          )
        ) {
          throw new ConflictException({
            codigo: 'CLAVE_REUTILIZADA',
            mensaje: 'Esta clave ya fue usada para otra propuesta.',
          });
        }
        return this.toOwnProposal(previous);
      }
    }
    if (link && await tx.propuesta.count({
      where: { id_propuesta_origen: link.proposalId, estado: { in: ['pendiente_evaluacion', 'en_revision'] } },
    })) {
      throw new ConflictException({ codigo: 'REPROGRAMACION_PENDIENTE', mensaje: 'Ya existe una reprogramación pendiente para esta actividad.' });
    }
    this.validateObjectiveFields(normalized);
    const categoria = await tx.categoriaActividad.findUnique({
      where: { codigo: normalized.categoria_codigo },
    });
    if (!categoria?.habilitada)
      throw new UnprocessableEntityException({
        codigo: 'CATEGORIA_NO_DISPONIBLE',
        mensaje: 'La categoría seleccionada no está habilitada.',
      });
    const {
      categoria_codigo: _codigo,
      inicio_previsto,
      fin_previsto,
      ...fields
    } = normalized;
    const propuesta = await tx.propuesta.create({
      data: {
        ...fields,
        inicio_previsto: new Date(inicio_previsto),
        fin_previsto: new Date(fin_previsto),
        id_categoria: categoria.id_categoria,
        id_proponente: actual.id_usuario,
        id_propuesta_origen: link?.proposalId,
        clave_creacion: clave,
        estado: 'pendiente_evaluacion',
        version_actual: 1,
      },
      include: { categoria: true },
    });
    await this.enqueueEvaluation(tx, propuesta);
    await this.audit.record(
      {
        id_actor: actual.id_usuario,
        entidad_afectada: 'propuesta',
        identificador_afectado: propuesta.id_propuesta,
        accion: 'propuesta_creada',
        motivo: link?.reason,
        metadatos_json: { version_propuesta: propuesta.version_actual },
        estado_nuevo: 'pendiente_evaluacion',
        evento_clave: `propuesta:${propuesta.id_propuesta}:v1:creada`,
      },
      tx,
    );
    return this.toOwnProposal(propuesta);
  }

  validateObjectiveFields(input: CrearPropuesta): void {
    if (Date.parse(input.inicio_previsto) <= Date.now()) {
      throw new UnprocessableEntityException({
        codigo: 'INICIO_PASADO',
        mensaje: 'El inicio de la actividad debe estar en el futuro.',
      });
    }
    if (Date.parse(input.fin_previsto) <= Date.parse(input.inicio_previsto)) {
      throw new UnprocessableEntityException({
        codigo: 'FECHAS_INVALIDAS',
        mensaje: 'La finalización debe ser posterior al inicio.',
      });
    }
    this.neighborhood.assertWithin(input.latitud_lugar, input.longitud_lugar);
  }

  async getMine(sesion?: SesionActual): Promise<PropuestaPropia[]> {
    const actual = this.requireSession(sesion);
    const rows = await this.prisma.client.propuesta.findMany({
      where: { id_proponente: actual.id_usuario },
      include: { categoria: true },
      orderBy: [{ creada_en: 'desc' }, { id_propuesta: 'asc' }],
    });
    return rows.map((row) => this.toOwnProposal(row));
  }

  async getByIdAuthorized(
    sesion: SesionActual | undefined,
    id: string,
  ): Promise<PropuestaPropia> {
    const actual = this.requireSession(sesion);
    const row = await this.prisma.client.propuesta.findUnique({
      where: { id_propuesta: id },
      include: { categoria: true, actividad: true, propuesta_origen: { include: { actividad: true } } },
    });
    if (!row)
      throw new NotFoundException({
        codigo: 'PROPUESTA_NO_ENCONTRADA',
        mensaje: 'La propuesta no existe.',
      });
    if (row.id_proponente !== actual.id_usuario)
      throw new ForbiddenException({
        codigo: 'PROPUESTA_AJENA',
        mensaje: 'Solo puedes consultar tus propias propuestas.',
      });
    const origin = row.propuesta_origen;
    return {
      ...this.toOwnProposal(row),
      ...(row.actividad ? { actividad: {
        id_actividad: row.actividad.id_actividad, estado: row.actividad.estado,
        motivo_cancelacion: row.actividad.motivo_cancelacion,
      } } : {}),
      ...(origin ? { reprogramacion_de: {
        id_propuesta: origin.id_propuesta,
        id_actividad: origin.actividad?.id_actividad ?? null,
        inicio: origin.inicio_previsto.toISOString(), fin: origin.fin_previsto.toISOString(),
      } } : {}),
    };
  }

  async getHistory(
    sesion: SesionActual | undefined,
    id: string,
  ): Promise<EventoHistorialPropuesta[]> {
    await this.getByIdAuthorized(sesion, id);
    const entries = await this.prisma.client.registroAuditoria.findMany({
      where: {
        entidad_afectada: 'propuesta',
        identificador_afectado: id,
        accion: { in: historyActions },
      },
      orderBy: [{ ocurrido_en: 'asc' }, { id_auditoria: 'asc' }],
      select: {
        id_auditoria: true,
        accion: true,
        ocurrido_en: true,
        estado_anterior: true,
        estado_nuevo: true,
        motivo: true,
        metadatos_json: true,
        evento_clave: true,
      },
    });
    const legacyEvaluations = entries.flatMap((entry) => {
      if (entry.accion !== 'evaluacion_aplicada' || recordedVersion(entry.metadatos_json)) return [];
      const [type, evaluationId, action] = entry.evento_clave?.split(':') ?? [];
      return type === 'evaluacion' && action === 'aplicada' && isUUID(evaluationId)
        ? [evaluationId]
        : [];
    });
    const evaluations = legacyEvaluations.length
      ? await this.prisma.client.evaluacionIa.findMany({
          where: { id_propuesta: id, id_evaluacion: { in: legacyEvaluations } },
          select: { id_evaluacion: true, version_propuesta: true },
        })
      : [];
    const versions = new Map(
      evaluations.map((evaluation) => [evaluation.id_evaluacion, evaluation.version_propuesta]),
    );

    return entries.map((entry) => {
      const [entity, entityId, version] = entry.evento_clave?.split(':') ?? [];
      const legacyVersion =
        entity === 'propuesta' && entityId === id && /^v[1-9]\d*$/.test(version ?? '')
          ? Number(version.slice(1))
          : versions.get(entityId) ?? null;
      return {
        id_evento: entry.id_auditoria,
        accion: entry.accion as AccionHistorialPropuesta,
        ocurrido_en: entry.ocurrido_en.toISOString(),
        version_propuesta: recordedVersion(entry.metadatos_json) ?? legacyVersion,
        estado_anterior: historyState(entry.estado_anterior),
        estado_nuevo: historyState(entry.estado_nuevo),
        motivo: entry.motivo,
      };
    });
  }

  async updateOwned(
    sesion: SesionActual | undefined,
    id: string,
    edit: EditarPropuesta,
  ): Promise<PropuestaPropia> {
    const identity = this.requireSession(sesion);
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${identity.id_usuario}::uuid FOR UPDATE`;
      this.access.assertCanPropose(await this.loadCurrentSession(tx, identity));
      await tx.$queryRaw`SELECT id_propuesta FROM propuesta WHERE id_propuesta = ${id}::uuid FOR UPDATE`;
      const row = await tx.propuesta.findUnique({
        where: { id_propuesta: id },
        include: { categoria: true, actividad: true },
      });
      if (!row) {
        throw new NotFoundException({ codigo: 'PROPUESTA_NO_ENCONTRADA', mensaje: 'La propuesta no existe.' });
      }
      if (row.id_proponente !== identity.id_usuario) {
        throw new ForbiddenException({ codigo: 'PROPUESTA_AJENA', mensaje: 'Solo puedes editar tus propias propuestas.' });
      }
      if (row.version_actual !== edit.version_propuesta) {
        throw new ConflictException({ codigo: 'VERSION_DESACTUALIZADA', mensaje: 'Vuelve a abrir la propuesta para editar la versión actual.' });
      }
      if (row.actividad || row.estado === 'aprobada' || row.estado === 'retirada') {
        throw new ConflictException({
          codigo: 'PROPUESTA_NO_EDITABLE',
          mensaje: row.actividad
            ? 'Los cambios de una actividad publicada se gestionan desde la actividad.'
            : 'La propuesta ya no admite cambios.',
        });
      }

      const { id_propuesta: _id, version_actual: _version, ...before } = this.toEvaluable(row);
      const keys = Object.keys(edit.cambios);
      if (!keys.length || keys.some((key) => !Object.hasOwn(before, key))) {
        throw new BadRequestException({ codigo: 'CAMBIOS_INVALIDOS', mensaje: 'Indica campos editables de la propuesta.' });
      }
      const candidate = this.normalizeContent({ ...before, ...edit.cambios });
      const fields = (Object.keys(before) as (keyof CrearPropuesta)[]).filter(
        (key) => before[key] !== candidate[key],
      );
      if (!fields.length) return this.toOwnProposal(row);

      const requiresEvaluation = fields.some((field) => {
        if (field !== 'titulo' && field !== 'descripcion') return true;
        const simplify = (text: string) => text.replace(/\s+/g, ' ').trim();
        return simplify(before[field]) !== simplify(candidate[field]);
      });
      if (requiresEvaluation) this.validateObjectiveFields(candidate);
      const category = await tx.categoriaActividad.findUnique({
        where: { codigo: candidate.categoria_codigo },
      });
      if (!category?.habilitada) {
        throw new UnprocessableEntityException({
          codigo: 'CATEGORIA_NO_DISPONIBLE',
          mensaje: 'La categoría seleccionada no está habilitada.',
        });
      }
      const { categoria_codigo: _code, inicio_previsto, fin_previsto, ...content } = candidate;
      const updated = await tx.propuesta.update({
        where: { id_propuesta: id },
        data: {
          ...content,
          id_categoria: category.id_categoria,
          inicio_previsto: new Date(inicio_previsto),
          fin_previsto: new Date(fin_previsto),
          version_actual: row.version_actual + Number(requiresEvaluation),
          estado: requiresEvaluation ? 'pendiente_evaluacion' : row.estado,
        },
        include: { categoria: true },
      });
      if (requiresEvaluation) await this.enqueueEvaluation(tx, updated);
      await this.audit.record({
        id_actor: identity.id_usuario,
        entidad_afectada: 'propuesta',
        identificador_afectado: id,
        accion: 'propuesta_editada',
        estado_anterior: row.estado,
        estado_nuevo: updated.estado,
        motivo: requiresEvaluation ? 'Cambio enviado a una nueva evaluación.' : 'Se corrigió el formato del texto.',
        metadatos_json: {
          version_propuesta: updated.version_actual,
          campos_modificados: fields,
          antes: before,
          despues: candidate,
        },
        evento_clave: `propuesta:${id}:edicion:${randomUUID()}`,
      }, tx);
      return this.toOwnProposal(updated);
    });
  }

  async submitForEvaluation(
    sesion: SesionActual | undefined,
    id: string,
  ): Promise<void> {
    const identity = this.requireSession(sesion);
    await this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id_usuario FROM usuario WHERE id_usuario = ${identity.id_usuario}::uuid FOR UPDATE`;
      this.access.assertCanPropose(await this.loadCurrentSession(tx, identity));
      const row = await tx.propuesta.findUnique({
        where: { id_propuesta: id },
        include: { categoria: true },
      });
      if (!row)
        throw new NotFoundException({
          codigo: 'PROPUESTA_NO_ENCONTRADA',
          mensaje: 'La propuesta no existe.',
        });
      if (row.id_proponente !== identity.id_usuario)
        throw new ForbiddenException({
          codigo: 'PROPUESTA_AJENA',
          mensaje: 'Solo puedes enviar tus propias propuestas.',
        });
      if (row.estado !== 'pendiente_evaluacion')
        throw new ConflictException({
          codigo: 'ESTADO_PROPUESTA_INVALIDO',
          mensaje: 'La propuesta ya salió de la espera de evaluación.',
        });
      await this.enqueueEvaluation(tx, row);
    });
  }

  private normalizeContent(body: CrearPropuesta): CrearPropuesta {
    const input = plainToInstance(CreateProposalDto, body);
    if (validateSync(input, { whitelist: true, forbidNonWhitelisted: true }).length) {
      throw new BadRequestException({ codigo: 'DATOS_INVALIDOS', mensaje: 'Revisa los campos de tu propuesta.' });
    }
    return {
      titulo: input.titulo,
      descripcion: input.descripcion,
      finalidad_comunitaria: input.finalidad_comunitaria,
      categoria_codigo: input.categoria_codigo,
      direccion_lugar: input.direccion_lugar,
      latitud_lugar: input.latitud_lugar,
      longitud_lugar: input.longitud_lugar,
      cupo_maximo: input.cupo_maximo,
      inicio_previsto: new Date(input.inicio_previsto).toISOString(),
      fin_previsto: new Date(input.fin_previsto).toISOString(),
    };
  }

  private requireSession(sesion?: SesionActual): SesionActual {
    if (!sesion)
      throw new UnauthorizedException({
        codigo: 'NO_AUTENTICADO',
        mensaje: 'Necesitas iniciar sesión para consultar o crear propuestas.',
      });
    return sesion;
  }

  private async loadCurrentSession(
    client: Prisma.TransactionClient,
    sesion: Pick<SesionActual, 'id_usuario'>,
  ): Promise<SesionActual> {
    const usuario = await client.usuario.findUnique({
      where: { id_usuario: sesion.id_usuario },
      include: { persona: true, roles: { include: { rol: true } } },
    });
    if (!usuario)
      throw new UnauthorizedException({
        codigo: 'NO_AUTENTICADO',
        mensaje: 'La cuenta de la sesión ya no está disponible.',
      });
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Guayaquil',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const cutoff = `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`;
    return {
      id_usuario: usuario.id_usuario,
      correo: usuario.correo,
      correo_verificado: usuario.correo_verificado,
      perfil_completo: usuario.perfil_completo,
      mayor_edad:
        usuario.persona.fecha_nacimiento !== null &&
        usuario.persona.fecha_nacimiento.toISOString().slice(0, 10) <= cutoff,
      estado: usuario.estado,
      puntos: usuario.puntos,
      estrellas: usuario.estrellas.toNumber(),
      roles: usuario.roles.map(
        ({ rol }) => rol.nombre as SesionActual['roles'][number],
      ),
    };
  }

  private async enqueueEvaluation(
    tx: Prisma.TransactionClient,
    row: ProposalRow,
  ): Promise<void> {
    await tx.solicitudEvaluacion.upsert({
      where: {
        id_propuesta_version_propuesta: {
          id_propuesta: row.id_propuesta,
          version_propuesta: row.version_actual,
        },
      },
      update: {},
      create: {
        id_propuesta: row.id_propuesta,
        version_propuesta: row.version_actual,
        evento_clave: `propuesta:${row.id_propuesta}:v${row.version_actual}`,
        contenido_json: { ...this.toEvaluable(row) },
      },
    });
  }

  toEvaluable(row: ProposalRow): PropuestaEvaluable {
    return {
      id_propuesta: row.id_propuesta,
      version_actual: row.version_actual,
      categoria_codigo: row.categoria
        .codigo as PropuestaEvaluable['categoria_codigo'],
      titulo: row.titulo,
      descripcion: row.descripcion,
      finalidad_comunitaria: row.finalidad_comunitaria,
      direccion_lugar: row.direccion_lugar,
      latitud_lugar: row.latitud_lugar.toNumber(),
      longitud_lugar: row.longitud_lugar.toNumber(),
      inicio_previsto: row.inicio_previsto.toISOString(),
      fin_previsto: row.fin_previsto.toISOString(),
      cupo_maximo: row.cupo_maximo,
    };
  }

  toOwnProposal(row: ProposalRow): PropuestaPropia {
    return {
      ...this.toEvaluable(row),
      id_proponente: row.id_proponente,
      estado: row.estado,
      creada_en: row.creada_en.toISOString(),
    };
  }

  getCurrentSession(
    sesion: SesionActual | undefined,
    tx: Prisma.TransactionClient = this.prisma.client,
  ): Promise<SesionActual> {
    return this.loadCurrentSession(tx, this.requireSession(sesion));
  }

  getAccountSession(
    id_usuario: string,
    tx: Prisma.TransactionClient,
  ): Promise<SesionActual> {
    return this.loadCurrentSession(tx, { id_usuario });
  }
}
