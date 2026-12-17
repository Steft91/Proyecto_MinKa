import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { RegistrationGatewayModule } from '../registration-gateway/registration-gateway.module.js';
import { ReputationClient } from '../reputation/reputation-client.js';
import { ActivityAttendanceController, AdminAttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';

@Module({
  imports: [PrismaModule, AccessControlModule, AuditModule, IdentityModule, RegistrationGatewayModule],
  controllers: [ActivityAttendanceController, AdminAttendanceController],
  providers: [AttendanceService, ReputationClient],
})
export class AttendanceModule {}
