import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { RegistrationGatewayModule } from '../registration-gateway/registration-gateway.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

@Module({
  imports: [PrismaModule, RegistrationGatewayModule],
  controllers: [CatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
