import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { GoogleSessionGuard } from '../identity/google-session.guard.js';
import { ReputationHistoryController, ReputationHistoryService } from './reputation-history.controller.js';
import { ReputationClient } from './reputation-client.js';

@Module({
  imports: [PrismaModule, IdentityModule],
  controllers: [ReputationHistoryController],
  providers: [GoogleSessionGuard, ReputationClient, ReputationHistoryService],
})
export class ReputationModule {}
