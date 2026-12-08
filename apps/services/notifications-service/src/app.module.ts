import { Module } from "@nestjs/common";
import { PrismaModule } from "./database/prisma.module.js";
import { HealthController } from "./health.controller.js";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { NotificationController } from "./notification.controller.js";
import { NotificationService } from "./notification.service.js";
@Module({ imports: [PrismaModule], controllers: [HealthController, NotificationController], providers: [InternalRequestGuard, NotificationService] })
export class AppModule {}
