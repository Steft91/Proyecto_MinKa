import { Module } from "@nestjs/common";
import { PrismaModule } from "./database/prisma.module.js";
import { HealthController } from "./health.controller.js";
import { ReputationController } from "./reputation.controller.js";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { ReputationService } from "./reputation.service.js";

@Module({ imports: [PrismaModule], controllers: [HealthController, ReputationController], providers: [InternalRequestGuard, ReputationService] })
export class AppModule {}
