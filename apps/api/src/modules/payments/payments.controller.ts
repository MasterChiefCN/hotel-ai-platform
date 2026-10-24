import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { PaymentsService } from './payments.service';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { WechatError } from '../../../../../packages/payments/src/wechat';

@Controller('billing')
@UseGuards(CsrfGuard, SessionGuard)
export class PaymentController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}
  @Get('payments') capability() {
    return this.payments.engine.capability();
  }
  @Post('orders/:id/wechat') start(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.payments.start(req, uuid(id));
  }
  @Get('orders/:id/wechat') view(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.payments.engine.view(req.identity.user.id, uuid(id));
  }
  @Post('orders/:id/wechat/query') @HttpCode(200) query(
    @Req() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.payments.query(req, uuid(id));
  }
  @Post('orders/:id/cancel') cancel(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.payments.engine.cancel(req.identity, uuid(id));
  }
}
@Controller('admin/billing/payments')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminPaymentController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}
  @Get() capability() {
    return this.payments.engine.capability();
  }
  @Get('wechat') settings() {
    return this.payments.settings();
  }
  @Patch('wechat') save(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.payments.save(req, body);
  }
  @Post('wechat/test') @HttpCode(200) test(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.payments.test(req, body);
  }
  @Get('wechat/configurations') configurations() {
    return this.payments.configurations();
  }
  @Post('wechat/orders/:id/query') @HttpCode(200) query(
    @Req() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.payments.query(req, uuid(id), true);
  }
  @Get('wechat/reconciliations') runs(@Query() query: unknown) {
    return this.payments.reconciliations(query);
  }
  @Post('wechat/reconciliations') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.payments.createReconciliation(req, body);
  }
  @Get('wechat/reconciliations/:id') detail(@Param('id') id: string, @Query() query: unknown) {
    return this.payments.reconciliation(uuid(id), query);
  }
}
@Controller('payments/wechat')
export class WechatNotifyController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}
  @Post('notify/:id') @HttpCode(204) async notify(
    @Req() req: RawBodyRequest<Request>,
    @Param('id') id: string,
  ) {
    const headers: Record<string, string | undefined> = {};
    for (const name of [
      'wechatpay-timestamp',
      'wechatpay-nonce',
      'wechatpay-signature',
      'wechatpay-serial',
    ])
      headers[name] = req.get(name);
    try {
      await this.payments.engine.notify(uuid(id), headers, req.rawBody ?? Buffer.alloc(0));
    } catch (error) {
      if (error instanceof WechatError)
        throw new HttpException({ code: 'FAIL', message: '通知校验或订单核对失败' }, 400);
      throw error;
    }
  }
  @Post('notify') invalid() {
    throw new HttpException({ code: 'FAIL', message: '请使用后台生成的完整回调地址' }, 400);
  }
}
