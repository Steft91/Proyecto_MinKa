import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { IsIn, IsUUID } from 'class-validator';
import type { SessionRequest } from '../access-control/session-request.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { MotivoActividadDto } from './activity-lifecycle.dto.js';
import { ReassignmentService } from './reassignment.service.js';

class ProponerReasignacionDto extends MotivoActividadDto {
  @IsUUID()
  id_candidato!: string;
}

class ResponderReasignacionDto {
  @IsIn(['aceptar', 'rechazar'])
  decision!: 'aceptar' | 'rechazar';
}

@Controller()
@UseGuards(GoogleSessionGuard)
export class ReassignmentController {
  constructor(private readonly service: ReassignmentService) {}

  @Get('admin/activities/:id/reassign')
  panel(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.panel(req.sesion, id);
  }

  @Post('admin/activities/:id/reassign')
  propose(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: ProponerReasignacionDto) {
    return this.service.propose(req.sesion, id, body.id_candidato, body.motivo);
  }

  @Get('reassignments/me')
  mine(@Req() req: SessionRequest) {
    return this.service.mine(req.sesion);
  }

  @Post('reassignments/:id/respond')
  respond(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: ResponderReasignacionDto) {
    return this.service.respond(req.sesion, id, body.decision === 'aceptar');
  }

  @Post('admin/reassignments/:id/execute')
  execute(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.execute(req.sesion, id);
  }
}
