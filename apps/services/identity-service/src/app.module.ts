import { Module } from "@nestjs/common";
import { PrismaModule } from "./database/prisma.module.js";
import { AuthController } from "./auth.controller.js";
import { ProfileController } from "./profile.controller.js";
import { InternalIdentityController } from "./internal-identity.controller.js";
import { HealthController } from "./health.controller.js";
import { GoogleTokenVerifier } from "./google-token-verifier.js";
import { GoogleSessionGuard } from "./google-session.guard.js";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { IdentityService } from "./identity.service.js";
import { EligibilityDeliveryService } from "./eligibility-delivery.service.js";

@Module({
  imports: [PrismaModule],
  controllers: [
    AuthController,
    ProfileController,
    InternalIdentityController,
    HealthController,
  ],
  providers: [
    GoogleTokenVerifier,
    GoogleSessionGuard,
    InternalRequestGuard,
    IdentityService,
    EligibilityDeliveryService,
  ],
})
export class AppModule {}
