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
