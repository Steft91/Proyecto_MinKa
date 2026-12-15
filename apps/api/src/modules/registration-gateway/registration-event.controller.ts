import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Headers, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import { NotificationEventsService } from '../notification-events/notification-events.service.js';

class RegistrationNoticeDto {
  @IsString() @IsNotEmpty() @MaxLength(180) evento_clave!: string;
  @IsIn(['RegistrationCreated.v1', 'RegistrationCancelled.v1'])
  tipo!: 'RegistrationCreated.v1' | 'RegistrationCancelled.v1';
  @IsUUID('4') usuario!: string;
  @IsUUID('4') inscripcion!: string;
  @IsUUID('4') actividad!: string;
  @IsString() @MaxLength(180) titulo_actividad!: string;
  @IsDateString() ocurrido_en!: string;
  @IsBoolean() tardia!: boolean;
  @IsBoolean() posterior_al_inicio!: boolean;
}

@Controller('internal/registration-events')
export class RegistrationEventController {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationEventsService) {}

  @Post()
  async receive(@Headers('x-minka-internal-token') provided: string | undefined, @Body() input: RegistrationNoticeDto) {
    const expected = Buffer.from(process.env.REGISTRATION_SERVICE_TOKEN?.trim() ?? '');
    const actual = Buffer.from(provided ?? '');
    if (!expected.length || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new UnauthorizedException('Entrega interna no autorizada.');
    }
    const confirmation = input.tipo === 'RegistrationCreated.v1';
    return this.prisma.client.$transaction(async (tx) => {
      const recipient = await tx.usuario.findUnique({ where: { id_usuario: input.usuario }, select: { id_usuario: true } });
      if (!recipient) throw new NotFoundException('Destinatario no vinculado en la API.');
      await this.notifications.enqueue({
        evento_clave: input.evento_clave,
        tipo_evento: confirmation ? 'inscripcion_confirmada' : 'inscripcion_cancelada',
        id_destinatario: input.usuario, id_inscripcion: input.inscripcion, id_actividad: input.actividad,
        titulo: confirmation ? 'Inscripción confirmada' : 'Inscripción cancelada',
        mensaje: confirmation ? `Tu inscripción a ${input.titulo_actividad} fue confirmada.`
          : input.posterior_al_inicio ? `Se registró tu cancelación de ${input.titulo_actividad}. Su tratamiento está pendiente de revisión.`
          : input.tardia ? `Se registró tu cancelación tardía de ${input.titulo_actividad}.`
          : `Se registró tu cancelación de ${input.titulo_actividad} sin penalización.`,
        ocurrido_en: input.ocurrido_en,
      }, tx);
      return { recibida: true };
    });
  }
}
