import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { InfrastructureService } from './infrastructure.service';

@Module({ controllers: [HealthController], providers: [InfrastructureService] })
export class AppModule {}
