import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { IdentityController } from './identity.controller.js';
import { ProfileController } from './profile.controller.js';
import { GoogleSessionGuard } from './google-session.guard.js';
import { GoogleTokenVerifier } from './google-token-verifier.js';
import { IdentityService } from './identity.service.js';
import { IdentityClient } from './identity-client.js';
import { AccountStateSyncService } from './account-state-sync.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [IdentityController, ProfileController],
  providers: [GoogleSessionGuard, GoogleTokenVerifier, IdentityService, IdentityClient, AccountStateSyncService],
  exports: [IdentityService, GoogleTokenVerifier, IdentityClient],
})
export class IdentityModule {}
