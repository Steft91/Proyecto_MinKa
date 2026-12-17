/** Proyección versionada que community-service publica para reservar cupos. */
export interface ActivityCapacityProjection {
  titulo: string;
  inicio: string;
  cupo_maximo: number;
  publicada: boolean;
  version: number;
}

/** Proyección de permisos mínimos enviada por identity-service. */
export interface UserEligibilityProjection {
  estado_desde?: string;
  cuenta_activa: boolean;
  perfil_completo: boolean;
  mayor_edad: boolean;
  version: number;
}

export interface RegistrationSummary {
  actividad?: { titulo: string; inicio: string; publicada: boolean };
  id_inscripcion: string;
  id_usuario: string;
  id_actividad: string;
  estado:
    | "activa"
    | "pendiente_suspension"
    | "cancelada_ciudadano"
    | "cancelada_suspension"
    | "cancelada_actividad";
  inscrita_en: string;
  cancelada_en: string | null;
  penalizacion_pendiente: boolean;
}

export interface RegistrationCreatedV1 {
  eventId: string;
  eventType: "RegistrationCreated.v1";
  occurredAt: string;
  aggregateId: string;
  producer: "registration-service";
  payload: { registrationId: string; userId: string; activityId: string };
}

export interface RegistrationCancelledV1 {
  eventId: string;
  eventType: "RegistrationCancelled.v1";
  occurredAt: string;
  aggregateId: string;
  producer: "registration-service";
  payload: {
    registrationId: string;
    userId: string;
    activityId: string;
    lateCancellation: boolean;
    reason: string | null;
  };
}

export interface RegistrationSuspensionPendingV1 {
  eventId: string;
  eventType: "RegistrationSuspensionPending.v1";
  occurredAt: string;
  aggregateId: string;
  producer: "registration-service";
  payload: {
    registrationId: string;
    userId: string;
    activityId: string;
    accountVersion: number;
  };
}

export interface RegistrationReleasedForSuspensionV1 {
  eventId: string;
  eventType: "RegistrationReleasedForSuspension.v1";
  occurredAt: string;
  aggregateId: string;
  producer: "registration-service";
  payload: { registrationId: string; userId: string; activityId: string };
}
