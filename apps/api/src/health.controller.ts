import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InfrastructureService } from './infrastructure.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(InfrastructureService) private readonly infrastructure: InfrastructureService,
  ) {}
  @Get('live')
  live() {
    return { status: 'ok', service: 'hotel-ai-api' };
  }
  @Get('ready')
  async ready() {
    const checks = await this.infrastructure.readiness();
    if (!checks.database || !checks.redis)
      throw new ServiceUnavailableException({ status: 'not_ready', checks });
    return { status: 'ready', checks };
  }
}
