import { Module } from "@nestjs/common";
import { PrismaModule } from "./database/prisma.module.js";
import { HealthController } from "./health.controller.js";
import { InternalProjectionController } from "./internal-projection.controller.js";
import { InternalRequestGuard } from "./security/internal-request.guard.js";
import { RegistrationController } from "./registration.controller.js";
import { RegistrationService } from "./registration.service.js";
import { RegistrationSuspensionProcessor } from "./registration-suspension.processor.js";
import { RegistrationEventDeliveryService } from "./registration-event-delivery.service.js";

@Module({
  imports: [PrismaModule],
  controllers: [
    HealthController,
    InternalProjectionController,
    RegistrationController,
  ],
  providers: [
    InternalRequestGuard,
    RegistrationService,
    RegistrationSuspensionProcessor,
    RegistrationEventDeliveryService,
  ],
})
export class AppModule {}
