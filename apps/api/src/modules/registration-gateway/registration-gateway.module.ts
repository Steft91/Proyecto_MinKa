import {
  Controller,
  Get,
  Module,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { RegistrationSummary } from '@minka/contracts';
import type { SessionRequest } from '../access-control/session-request.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { IdentityModule } from '../identity/identity.module.js';

@Controller('registrations')
@UseGuards(GoogleSessionGuard)
export class RegistrationGatewayController {
  @Get('me')
  async mine(@Req() request: SessionRequest): Promise<RegistrationSummary[]> {
    const userId = request.sesion!.id_usuario;
    const base = process.env.REGISTRATION_SERVICE_URL?.trim();
    const token = process.env.REGISTRATION_SERVICE_TOKEN;
    if (!base || !token) {
      throw new ServiceUnavailableException(
        'El servicio de inscripciones no está configurado.',
      );
    }

    try {
      const response = await fetch(
        new URL(`${base.replace(/\/+$/, '')}/registrations/me`),
        {
          headers: {
            'x-minka-internal-token': token,
            'x-minka-user-id': userId,
          },
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) throw new Error('Consulta rechazada');

      const entries: unknown = await response.json();
      if (
        !Array.isArray(entries) ||
        entries.some((row) => row?.id_usuario !== userId)
      ) {
        throw new Error('Respuesta de inscripciones inválida');
      }

      return (entries as RegistrationSummary[]).map((row) => ({
        id_inscripcion: row.id_inscripcion,
        id_usuario: row.id_usuario,
        id_actividad: row.id_actividad,
        estado: row.estado,
        inscrita_en: row.inscrita_en,
        cancelada_en: row.cancelada_en,
        penalizacion_pendiente: row.penalizacion_pendiente,
      }));
    } catch {
      throw new ServiceUnavailableException(
        'No se pudieron consultar las inscripciones.',
      );
    }
  }
}

@Module({
  imports: [IdentityModule],
  controllers: [RegistrationGatewayController],
})
export class RegistrationGatewayModule {}
