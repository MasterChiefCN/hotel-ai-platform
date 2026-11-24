import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { BillingService } from './billing.service';

@Controller('public/billing')
export class PublicBillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans')
  @Header('Cache-Control', 'no-store')
  plans() {
    return this.billing.publicPlans();
  }
}

@Controller('billing')
@UseGuards(CsrfGuard, SessionGuard)
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans')
  @Header('Cache-Control', 'no-store')
  plans() {
    return this.billing.plans();
  }
  @Get('summary') summary(@Req() req: AuthRequest) {
    return this.billing.summary(req.identity.user.id);
  }
  @Get('ledger') ledger(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.billing.ledger(req.identity.user.id, query);
  }
  @Get('orders') orders(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.billing.orders(query, req.identity.user.id);
  }
  @Get('gifts') gifts(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.billing.giftRecords(req.identity.user.id, query);
  }
  @Get('check-in')
  @Header('Cache-Control', 'no-store')
  checkInStatus(@Req() req: AuthRequest) {
    return this.billing.checkInStatus(req.identity.user.id);
  }
  @Post('check-in')
  @HttpCode(200)
  checkIn(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.billing.checkIn(req, body);
  }
  @Post('orders') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.billing.create(req, body);
  }
}
@Controller('admin/billing')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminBillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans') plans() {
    return this.billing.plans(true);
  }
  @Get('registration-trial/settings')
  @Header('Cache-Control', 'no-store')
  registrationTrialSettings() {
    return this.billing.registrationTrialSettings();
  }
  @Get('registration-trial/records')
  registrationTrialRecords(@Query() query: unknown) {
    return this.billing.registrationTrialRecords(query);
  }
  @Get('check-in/settings') checkInSettings() {
    return this.billing.checkInSettings();
  }
  @Patch('check-in/settings') saveCheckInSettings(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.billing.saveCheckInSettings(req, body);
  }
  @Get('check-in/records') checkInRecords(@Query() query: unknown) {
    return this.billing.checkInRecords(query);
  }
  @Post('plans') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.billing.savePlan(req, null, body);
  }
  @Patch('plans/:id') update(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.billing.savePlan(req, uuid(id), body);
  }
  @Get('orders') orders(@Query() query: unknown) {
    return this.billing.orders(query);
  }
  @Get('gifts') gifts(@Query() query: unknown) {
    return this.billing.adminGiftRecords(query);
  }
  @Get('users/:id/gifts/options')
  @Header('Cache-Control', 'no-store')
  giftOptions(@Param('id') id: string) {
    return this.billing.giftOptions(uuid(id));
  }
  @Post('users/:id/gifts') createGift(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.billing.createGift(req, uuid(id), body);
  }
  @Post('gifts/:id/revoke')
  @HttpCode(200)
  revokeGift(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.billing.revokeGift(req, uuid(id), body);
  }
  @Post('orders/:id/confirm') confirm(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.billing.payment(req, uuid(id), body);
  }
  @Post('orders/:id/refund') refund(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.billing.payment(req, uuid(id), body, true);
  }
  @Get('users/:id/summary') summary(@Param('id') id: string) {
    return this.billing.summary(uuid(id));
  }
  @Get('users/:id/ledger') ledger(@Param('id') id: string, @Query() query: unknown) {
    return this.billing.ledger(uuid(id), query);
  }
}
