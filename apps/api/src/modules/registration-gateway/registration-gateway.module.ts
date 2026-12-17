import {
  Body, Controller, Delete, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post,
  Req, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaModule } from '../../database/prisma.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { SessionRequest } from '../access-control/session-request.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { NotificationEventsModule } from '../notification-events/notification-events.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { RegistrationClient } from './registration-client.js';
import { ActivityProjectionSyncService } from './activity-projection-sync.service.js';
import { RegistrationEventController } from './registration-event.controller.js';

class CancelRegistrationDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  motivo?: string;
}

@Controller()
@UseGuards(GoogleSessionGuard)
export class RegistrationGatewayController {
  constructor(
    private readonly registrations: RegistrationClient,
    private readonly prisma: PrismaService,
  ) {}

  @Get('registrations/me')
  async mine(@Req() request: SessionRequest) {
    const userId = request.sesion!.id_usuario;
    const entries = await this.registrations.request('registrations/me', 'GET', { userId });
    if (!Array.isArray(entries)) throw new ServiceUnavailableException('La consulta no devolvió una lista de inscripciones.');
    return entries.map((row: unknown) => this.registrations.summary(row, userId));
  }

  @Post('activities/:id/registrations')
  async create(@Req() request: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    if (request.sesion!.roles.includes('administrador')) {
      throw new ForbiddenException({ codigo: 'ADMINISTRADOR_NO_PARTICIPA', mensaje: 'La cuenta de administración no puede inscribirse como participante.' });
    }
    const activity = await this.prisma.client.actividad.findFirst({
      where: { id_actividad: id, estado: 'publicada' }, select: { id_actividad: true },
    });
    if (!activity) throw new NotFoundException('La actividad no está publicada.');
    const userId = request.sesion!.id_usuario;
    const entry = await this.registrations.request(`activities/${id}/registrations`, 'POST', { userId });
    return this.registrations.summary(entry, userId);
  }

  @Delete('registrations/:id')
  async cancel(
    @Req() request: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body?: CancelRegistrationDto,
  ) {
    const userId = request.sesion!.id_usuario;
    const entry = await this.registrations.request(`registrations/${id}`, 'DELETE', {
      userId, body: body ?? {},
    });
    return this.registrations.summary(entry, userId);
  }
}

@Module({
  imports: [IdentityModule, PrismaModule, NotificationEventsModule],
  controllers: [RegistrationGatewayController, RegistrationEventController],
  providers: [RegistrationClient, ActivityProjectionSyncService],
  exports: [RegistrationClient],
})
export class RegistrationGatewayModule {}
