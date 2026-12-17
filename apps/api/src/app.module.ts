import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { HealthController } from './health.controller.js';
import { PrismaModule } from './database/prisma.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ProposalsModule } from './modules/proposals/proposals.module.js';
import { AdminReviewModule } from './modules/admin-review/admin-review.module.js';
import { EvaluationResultsModule } from './modules/evaluation-results/evaluation-results.module.js';
import { ActivityLifecycleModule } from './modules/activity-lifecycle/activity-lifecycle.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { RegistrationGatewayModule } from './modules/registration-gateway/registration-gateway.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { ReputationModule } from './modules/reputation/reputation.module.js';

@Module({
  imports: [
    PrismaModule,
    AccessControlModule,
    CatalogModule,
    ProposalsModule,
    AdminReviewModule,
    EvaluationResultsModule,
    IdentityModule,
    RegistrationGatewayModule,
    AttendanceModule,
    ReputationModule,
    ActivityLifecycleModule,
  ],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
