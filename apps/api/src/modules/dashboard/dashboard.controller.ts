import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { CsrfGuard, SessionGuard, type AuthRequest } from '../identity/security.service';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(CsrfGuard, SessionGuard)
export class DashboardController {
  constructor(@Inject(DashboardService) private readonly dashboard: DashboardService) {}

  @Get('overview')
  overview(@Req() req: AuthRequest) {
    return this.dashboard.overview(req.identity.user.id);
  }
}
