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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { PromotionService } from './promotion.service';

@Controller('promotion')
export class PromotionController {
  constructor(@Inject(PromotionService) private readonly promotion: PromotionService) {}

  @Get('r/:code')
  @Header('Referrer-Policy', 'no-referrer')
  async refer(@Req() req: Request, @Res() res: Response, @Param('code') code: string) {
    await this.promotion.capture(req, res, code);
    return res.redirect(303, '/register');
  }

  @Get()
  @UseGuards(SessionGuard)
  summary(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.promotion.summary(req.identity.user.id, query, { includeShareUrl: true });
  }

  @Post('poster')
  @HttpCode(200)
  @UseGuards(CsrfGuard, SessionGuard)
  poster(@Req() req: AuthRequest) {
    return this.promotion.poster(req);
  }
}

@Controller('admin/promotion')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminPromotionController {
  constructor(@Inject(PromotionService) private readonly promotion: PromotionService) {}

  @Get()
  settings() {
    return this.promotion.settings();
  }

  @Patch()
  save(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.promotion.save(req, body);
  }

  @Get('orders')
  orders(@Query() query: unknown) {
    return this.promotion.orders(query);
  }

  @Get('account')
  account(@Query() query: unknown) {
    return this.promotion.account(query);
  }

  @Post('orders/:id/hold')
  @HttpCode(200)
  hold(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.promotion.hold(req, id, body);
  }

  @Post('orders/:id/refund')
  @HttpCode(200)
  refund(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.promotion.refund(req, id, body);
  }

  @Post('adjust')
  @HttpCode(200)
  adjust(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.promotion.adjust(req, body);
  }
}
