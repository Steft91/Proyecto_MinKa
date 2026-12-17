/** Contratos provisionales basados en el diccionario de datos de Minka. */
export type EstadoUsuario = "activo" | "suspendido";
export type NombreRol = "ciudadano" | "organizador" | "administrador";
export type CategoriaCodigo =
  "limpieza" | "recuperacion_espacios" | "reciclaje" | "convivencia";

/** Datos calculados por identidad para una cuenta registrada. */
export interface SesionActual {
  id_usuario: string;
  correo: string;
  correo_verificado: boolean;
  perfil_completo: boolean;
  mayor_edad: boolean;
  estado: EstadoUsuario;
  roles: NombreRol[];
  puntos: number;
  estrellas: number;
}

export interface MovimientoReputacionPersonal {
  id_movimiento: string;
  creado_en: string;
  tipo: 'participacion' | 'asistencia_sin_actividad' | 'cancelacion_tardia' | 'inasistencia' | 'correccion';
  actividad: string;
  explicacion: string;
  puntos_delta: number;
  estrellas_delta: number;
  puntos_despues: number;
  estrellas_despues: number;
}

export interface PerfilIdentidad {
  nombres: string | null;
  apellidos: string | null;
  fecha_nacimiento: string | null;
  sector_residencia: string | null;
}

export interface CuentaIdentidad {
  version_reputacion?: number;
  google_subject: string;
  sesion: SesionActual;
  perfil: PerfilIdentidad;
}

export interface CuentaPreexistente {
  id_usuario: string;
  perfil_completo: boolean;
  estado: EstadoUsuario;
  perfil: PerfilIdentidad;
}

/** @deprecated Usar SesionActual en las nuevas funcionalidades. */
export interface UsuarioResumen {
  id: string;
  email: string;
  emailVerificado: boolean;
  nombre: string;
  activo: boolean;
  edad?: number;
  reputacion: number;
}

/** Copia de la versión enviada a IA. Fechas ISO 8601 en UTC. */
export interface PropuestaEvaluable {
  id_propuesta: string;
  version_actual: number;
  categoria_codigo: CategoriaCodigo;
  titulo: string;
  descripcion: string;
  finalidad_comunitaria: string;
  direccion_lugar: string;
  latitud_lugar: number;
  longitud_lugar: number;
  inicio_previsto: string;
  fin_previsto: string;
  cupo_maximo: number;
}

/** true indica una alerta detectada. Su ausencia no confirma una evaluación válida. */
export interface IndicadoresEvaluacion {
  finalidad_no_comunitaria: boolean;
  incoherencia: boolean;
  cobro_obligatorio: boolean;
  solicitud_datos_sensibles: boolean;
  fraude: boolean;
  violencia_discriminacion: boolean;
  riesgo_fisico: boolean;
  manipulacion_instrucciones: boolean;
  ambiguedad: boolean;
}

/** Resultado interno del adaptador, incluso ante fallo del proveedor. */
export interface ResultadoEvaluacion {
  id_propuesta: string;
  version_propuesta: number;
  resultado: "favorable" | "requiere_revision" | "error";
  indicadores_json: IndicadoresEvaluacion;
  razones: string | null;
  version_politica: string;
  respuesta_valida: boolean;
}

/** Un evento para un destinatario. La clave es única por evento y destinatario. */
export interface EventoNotificable {
  evento_clave: string;
  tipo_evento: string;
  id_destinatario: string;
  id_actividad?: string;
  id_propuesta?: string;
  id_inscripcion?: string;
  titulo: string;
  mensaje: string;
  ocurrido_en: string;
}

export interface CategoriaPublica {
  id_categoria: string;
  codigo: CategoriaCodigo;
  nombre: string;
}

/** Copia aprobada que se almacena en actividad.contenido_aprobado_json. */
export type ContenidoActividadPublicada = Omit<
  PropuestaEvaluable,
  "id_propuesta" | "version_actual"
>;

export interface ActividadPublica extends ContenidoActividadPublicada {
  id_actividad: string;
  id_propuesta: string;
  id_organizador_actual: string;
  version_publicada: number;
  estado: "publicada";
  cupos_disponibles: number;
  reprogramada_en: string | null;
  horario_anterior: { inicio_previsto: string; fin_previsto: string } | null;
}

export interface ReprogramarActividad {
  inicio_previsto: string;
  fin_previsto: string;
  motivo: string;
}

export interface SolicitudReasignacion {
  id_reasignacion: string;
  id_actividad: string;
  titulo: string;
  id_candidato: string;
  estado: "pendiente" | "aceptada" | "rechazada" | "aplicada";
  motivo: string;
}

export interface PanelReasignacion {
  motivo_no_disponible?: string;
  solicitud: SolicitudReasignacion | null;
  candidatos: { id_usuario: string; nombre: string }[];
  admite_solicitud: boolean;
}

export interface GestionActividad {
  id_actividad: string;
  id_propuesta: string;
  titulo: string;
  estado: "publicada" | "finalizada" | "cancelada";
  motivo_cancelacion: string | null;
  puede_reprogramar: boolean;
  puede_administrar: boolean;
  inicio_previsto: string;
  fin_previsto: string;
  puede_gestionar_asistencia?: boolean;
}

export type HitoAsistencia = "entrada" | "salida" | "finalizacion";
export type HitoQrAsistencia = "entrada" | "salida";
export type EstadoExcepcionAsistencia = "pendiente" | "aprobada" | "rechazada";
export type ResultadoFinalizacion = "participacion_completa" | "asistencia_sin_actividad" | "inasistencia_confirmada";

export interface ExcepcionAsistencia {
  id_excepcion: string;
  id_actividad: string;
  id_usuario: string;
  nombre_participante: string;
  titulo_actividad: string;
  hito: HitoAsistencia;
  estado: EstadoExcepcionAsistencia;
  motivo: string;
  testigo: string;
  evidencia: string;
  reportada_en: string;
  decision_motivo: string | null;
  resuelta_en?: string | null;
  nombre_revisor?: string | null;
  resultado_finalizacion?: ResultadoFinalizacion | null;
}

export interface PanelAsistencia {
  id_actividad: string;
  titulo: string;
  inicio_previsto: string;
  fin_previsto: string;
  sesion: { abierta_en: string; cerrada_en: string | null } | null;
  puede_iniciar: boolean;
  puede_cerrar: boolean;
  puede_finalizar: boolean;
  participantes: Array<{
    id_usuario: string;
    nombre: string;
    estado_inscripcion: "activa";
    entrada: EstadoExcepcionAsistencia | "confirmada_qr" | "sin_registro";
    salida: EstadoExcepcionAsistencia | "confirmada_qr" | "sin_registro";
    resultado_finalizacion: ResultadoFinalizacion | null;
    estado_finalizacion: EstadoExcepcionAsistencia | null;
  }>;
}

export interface ReporteFinalizacionAsistencia {
  testigo: string;
  evidencia_grupal: string;
  resultados: Array<{ id_usuario: string; resultado: ResultadoFinalizacion }>;
}

export interface CodigoQrTemporal {
  token: string;
  hito: HitoQrAsistencia;
  vence_en: string;
}

export interface ResultadoEscaneoAsistencia {
  id_registro: string;
  hito: HitoQrAsistencia;
  registrado_en: string;
  distancia_m: number;
  precision_m: number;
}

export interface FiltrosCatalogo {
  category?: string;
  dateFrom?: string;
  dateTo?: string;
  location?: string;
}

export type EstadoPropuesta =
  | "pendiente_evaluacion"
  | "en_revision"
  | "aprobada"
  | "rechazada"
  | "retirada";
export type CrearPropuesta = ContenidoActividadPublicada;

export interface PropuestaPropia extends PropuestaEvaluable {
  actividad?: { id_actividad: string; estado: GestionActividad["estado"]; motivo_cancelacion: string | null };
  reprogramacion_de?: { id_propuesta: string; id_actividad: string | null; inicio: string; fin: string };
  id_proponente: string;
  estado: EstadoPropuesta;
  creada_en: string;
}

export type AccionHistorialPropuesta =
  | "propuesta_creada"
  | "propuesta_editada"
  | "evaluacion_aplicada"
  | "evaluacion_derivada"
  | "revision_administrativa";

export interface EditarPropuesta {
  version_propuesta: number;
  cambios: Partial<CrearPropuesta>;
}

export interface EventoHistorialPropuesta {
  id_evento: string;
  accion: AccionHistorialPropuesta;
  ocurrido_en: string;
  version_propuesta: number | null;
  estado_anterior: EstadoPropuesta | null;
  estado_nuevo: EstadoPropuesta | null;
  motivo: string | null;
}

/** Acuse del servicio de A. La aceptación del envío no equivale a aprobación. */
export interface EvaluacionAceptada {
  id_propuesta: string;
  version_propuesta: number;
  aceptada: true;
}

export interface ElegibilidadPropuesta {
  puede_proponer: boolean;
  motivo: string | null;
}

export interface PropuestaRevision extends PropuestaPropia {
  evaluacion: {
    id_evaluacion: string;
    resultado: ResultadoEvaluacion["resultado"];
    razones: string | null;
    respuesta_valida: boolean;
    version_propuesta: number;
    version_politica: string;
    indicadores_json: unknown;
  } | null;
  motivo_derivacion: string | null;
}

export interface DecisionPropuesta {
  decision: "aprobar" | "rechazar";
  motivo: string;
  version_propuesta: number;
}

export interface RevisionResuelta {
  id_revision: string;
  id_propuesta: string;
  estado: "aprobada" | "rechazada";
  id_actividad: string | null;
}

/** Evento resuelto por attendance-service; solo una clave por participación. */
export interface ParticipacionResuelta {
  evento_clave: string;
  id_usuario: string;
  id_actividad: string;
  resultado: "completada" | "cancelacion_tardia" | "inasistencia";
  ocurrido_en: string;
}

export interface SolicitudAvisoInterno {
  evento_clave: string;
  tipo_evento: string;
  id_destinatario: string;
  destinatario_correo: string;
  titulo: string;
  mensaje: string;
  payload: Record<string, unknown>;
}

export * from "./registration.js";
