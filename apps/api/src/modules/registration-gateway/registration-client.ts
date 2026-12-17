import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { RegistrationSummary } from '@minka/contracts';

@Injectable()
export class RegistrationClient {
  enabled(): boolean {
    return Boolean(process.env.REGISTRATION_SERVICE_URL?.trim());
  }

  async request(path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', options?: {
    userId?: string;
    body?: object;
    timeout?: number;
  }): Promise<unknown> {
    const base = process.env.REGISTRATION_SERVICE_URL?.trim();
    const token = process.env.REGISTRATION_SERVICE_TOKEN?.trim();
    if (!base || !token) {
      throw new ServiceUnavailableException('El servicio de inscripciones no está configurado.');
    }
    let response: Response;
    try {
      const init: RequestInit = {
        method,
        headers: {
          'x-minka-internal-token': token,
          ...(options?.userId ? { 'x-minka-user-id': options.userId } : {}),
          ...(options?.body ? { 'content-type': 'application/json' } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(options?.timeout ?? 5000),
      };
      if (method !== 'GET' && options?.body) init.body = JSON.stringify(options.body);
      response = await fetch(new URL(`${base.replace(/\/+$/, '')}/${path}`), init);
    } catch {
      throw new ServiceUnavailableException('El servicio de inscripciones no está disponible.');
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if ([400, 403, 404, 409, 422, 503].includes(response.status) && data && typeof data === 'object') {
        const details = data as Record<string, unknown>;
        const message = details.mensaje ?? details.message;
        throw new HttpException({
          codigo: typeof details.codigo === 'string' ? details.codigo : 'INSCRIPCION_RECHAZADA',
          mensaje: typeof message === 'string' ? message : 'El servicio rechazó la solicitud.',
        }, response.status);
      }
      throw new ServiceUnavailableException('No se pudo comunicar con el servicio de inscripciones.');
    }
    return data;
  }

  summary(entry: unknown, userId: string): RegistrationSummary {
    if (!entry || typeof entry !== 'object' || !('id_usuario' in entry) || entry.id_usuario !== userId) {
      throw new ServiceUnavailableException('El servicio devolvió una inscripción inválida.');
    }
    const row = entry as RegistrationSummary;
    return {
      id_inscripcion: row.id_inscripcion,
      id_usuario: row.id_usuario,
      id_actividad: row.id_actividad,
      estado: row.estado,
      inscrita_en: row.inscrita_en,
      cancelada_en: row.cancelada_en,
      penalizacion_pendiente: row.penalizacion_pendiente,
      ...(typeof row.actividad?.titulo === 'string' && typeof row.actividad.inicio === 'string' &&
        typeof row.actividad.publicada === 'boolean' ? {
        actividad: { titulo: row.actividad.titulo, inicio: row.actividad.inicio, publicada: row.actividad.publicada },
      } : {}),
    };
  }

  async availability(ids: string[]): Promise<Map<string, number>> {
    const capacities = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const rows = await this.request('internal/activities/capacity/query', 'POST', {
        body: { actividades: batch },
      });
      if (!Array.isArray(rows)) {
        throw new ServiceUnavailableException('No se pudo comprobar la disponibilidad.');
      }
      for (const row of rows as unknown[]) {
        if (row && typeof row === 'object' && 'id_actividad' in row && typeof row.id_actividad === 'string' &&
            'cupos_disponibles' in row && typeof row.cupos_disponibles === 'number' &&
            batch.includes(row.id_actividad) && Number.isSafeInteger(row.cupos_disponibles) &&
            row.cupos_disponibles >= 0) {
          capacities.set(row.id_actividad, row.cupos_disponibles);
        }
      }
    }
    return capacities;
  }

  async attendanceRoster(activityId: string): Promise<Array<{
    id_inscripcion: string;
    id_usuario: string;
    estado: 'activa';
  }>> {
    const result = await this.request(`internal/activities/${activityId}/attendance-roster`, 'GET');
    if (!Array.isArray(result)) {
      throw new ServiceUnavailableException('No se pudo cargar la lista de participantes.');
    }
    return result.filter((row): row is {
      id_inscripcion: string;
      id_usuario: string;
      estado: 'activa';
    } => !!row && typeof row === 'object' && 'id_inscripcion' in row &&
      typeof row.id_inscripcion === 'string' && 'id_usuario' in row &&
      typeof row.id_usuario === 'string' && 'estado' in row &&
      row.estado === 'activa');
  }
}
