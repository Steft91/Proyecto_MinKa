import { Body, Controller, Get, Headers, Module, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { AccessControlModule } from '../access-control/access-control.module.js';
import type { SessionRequest } from '../access-control/session-request.js';
import { AuditModule } from '../audit/audit.module.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationEventsModule } from '../notification-events/notification-events.module.js';
import { ProposalsModule } from '../proposals/proposals.module.js';
import { MotivoActividadDto, ReprogramarActividadDto } from './activity-lifecycle.dto.js';
import { ReassignmentController } from './reassignment.controller.js';
import { ReassignmentService } from './reassignment.service.js';
import { ActivityLifecycleService } from './activity-lifecycle.service.js';

@Controller('activities')
@UseGuards(GoogleSessionGuard)
class ActivityLifecycleController {
  constructor(private readonly lifecycle: ActivityLifecycleService) {}

  @Get(':id/management')
  management(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.management(req.sesion, id);
  }

  @Post(':id/reschedule')
  reschedule(
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReprogramarActividadDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.lifecycle.reschedule(req.sesion, id, body, key);
  }

  @Post(':id/cancel')
  cancel(@Req() req: SessionRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: MotivoActividadDto) {
    return this.lifecycle.cancel(req.sesion, id, body.motivo);
  }
}

@Module({
  imports: [PrismaModule, AccessControlModule, AuditModule, IdentityModule, NotificationEventsModule, ProposalsModule],
  controllers: [ActivityLifecycleController, ReassignmentController],
  providers: [ActivityLifecycleService, ReassignmentService],
})
export class ActivityLifecycleModule {}
