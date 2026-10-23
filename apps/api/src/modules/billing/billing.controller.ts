import {
  Body,
  Controller,
  Get,
  HttpException,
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
  @Get('plans') plans() {
    return this.billing.publicPlans();
  }
}

@Controller('billing')
@UseGuards(CsrfGuard, SessionGuard)
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans') plans() {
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
  @Post('orders') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.billing.create(req, body);
  }
  @Post('orders/:id/cancel') cancel(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.billing.cancel(req, uuid(id));
  }
  @Post('orders/:id/wechat') wechat(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.billing.wechat(req.identity.user.id, uuid(id));
  }
}
@Controller('admin/billing')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminBillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans') plans() {
    return this.billing.plans(true);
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
  @Get('payments') payments() {
    return {
      wechat: { implemented: false, enabled: false, notifyPath: '/api/v1/payments/wechat/notify' },
      manualConfirmation: true,
    };
  }
}
// 占位回调绝不验收或更改订单；接入时须单独实现原文验签、解密、金额校验及幂等事务。
@Controller('payments/wechat')
export class WechatPlaceholderController {
  @Post('notify') notify() {
    throw new HttpException('微信支付尚未接入', 501);
  }
}
