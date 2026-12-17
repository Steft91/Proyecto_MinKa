import {
  ConflictException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CuentaIdentidad } from '@minka/contracts';
import { isUUID } from 'class-validator';

@Injectable()
export class IdentityClient {
  enabled(): boolean {
    return Boolean(process.env.IDENTITY_SERVICE_URL?.trim());
  }

  async accountState(id: string): Promise<'activo' | 'suspendido' | undefined> {
    return (await this.accountSnapshot(id))?.estado;
  }

  async accountSnapshot(id: string): Promise<{
    estado: 'activo' | 'suspendido';
    reputacion?: { puntos: number; estrellas: number; version: number };
  } | undefined> {
    const base = process.env.IDENTITY_SERVICE_URL?.trim().replace(/\/+$/, '');
    const token = process.env.IDENTITY_SERVICE_TOKEN?.trim();
    const failure = () => new ServiceUnavailableException('No se pudo confirmar el estado oficial en Identidad.');
    if (!base || !token || !isUUID(id, '4')) throw failure();
    const response = await fetch(`${base}/internal/users/${id}/eligibility`, {
      redirect: 'error', signal: AbortSignal.timeout(2000),
      headers: { 'x-minka-internal-token': token },
    }).catch(() => null);
    if (response?.status === 404) return undefined;
    const state: unknown = response?.ok ? await response.json().catch(() => null) : null;
    if (!state || typeof state !== 'object' || !('cuenta_activa' in state) ||
        typeof state.cuenta_activa !== 'boolean') throw failure();
    const reputacion = 'reputacion' in state ? state.reputacion as { puntos?: number; estrellas?: number; version?: number } | undefined : undefined;
    if (reputacion && (!Number.isInteger(reputacion.puntos) || reputacion.puntos! < 0 ||
        !Number.isInteger(reputacion.version) || reputacion.version! < 1 ||
        typeof reputacion.estrellas !== 'number' || !Number.isFinite(reputacion.estrellas) ||
        reputacion.estrellas < 0 || reputacion.estrellas > 5)) throw failure();
    return {
      estado: state.cuenta_activa ? 'activo' : 'suspendido',
      reputacion: reputacion as { puntos: number; estrellas: number; version: number } | undefined,
    };
  }

  async request(
    subject: string,
    path: string,
    method: 'GET' | 'POST' | 'PATCH',
    body?: object,
  ) {
    const base = process.env.IDENTITY_SERVICE_URL?.trim();
    const token = process.env.IDENTITY_SERVICE_TOKEN?.trim();
    if (!base || !token)
      throw new ServiceUnavailableException('Identidad no está configurado.');

    let response: Response;
    try {
      const options: RequestInit = {
        method,
        headers: {
          'x-minka-internal-token': token,
          'content-type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      };
      if (method !== 'GET' && body) options.body = JSON.stringify(body);
      response = await fetch(
        `${base.replace(/\/+$/, '')}/internal/users/google/${path}`,
        options,
      );
    } catch {
      throw new ServiceUnavailableException('Identidad no está disponible.');
    }
    if (!response.ok) {
      if (response.status === 403 && method === 'PATCH') {
        const details = await response.json().catch(() => null) as { message?: unknown } | null;
        if (details?.message === 'La persona debe tener al menos 18 años.') {
          throw new HttpException({ codigo: 'MAYORIA_EDAD_REQUERIDA', mensaje: details.message }, 403);
        }
      }
      if ([400, 401, 403, 404, 409].includes(response.status)) {
        throw new HttpException(
          'Identidad rechazó la operación.',
          response.status,
        );
      }
      throw new ServiceUnavailableException(
        'Identidad no pudo completar la operación.',
      );
    }
    const account = (await response
      .json()
      .catch(() => null)) as CuentaIdentidad | null;
    if (
      !account ||
      account.google_subject !== subject ||
      typeof account.sesion?.id_usuario !== 'string' ||
      !isUUID(account.sesion.id_usuario, '4')
    ) {
      throw new ConflictException(
        'Identidad devolvió una cuenta inconsistente.',
      );
    }
    if (
      !account.perfil ||
      typeof account.sesion.perfil_completo !== 'boolean' ||
      !['activo', 'suspendido'].includes(account.sesion.estado) ||
      account.sesion.correo_verificado !== true ||
      typeof account.sesion.correo !== 'string' ||
      typeof account.sesion.mayor_edad !== 'boolean'
    ) {
      throw new ServiceUnavailableException(
        'Identidad devolvió un perfil inválido.',
      );
    }
    return account;
  }
}
