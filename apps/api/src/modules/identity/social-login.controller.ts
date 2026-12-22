import {
  Body,
  Controller,
  Get,
  Header,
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
import { z } from 'zod';
import { parse } from '../validation';
import {
  CsrfGuard,
  PlatformGuard,
  SecurityService,
  SessionGuard,
  type AuthRequest,
} from './security.service';
import { SocialLoginService, WECHAT_FLOW_COOKIE } from './social-login.service';
import { InfrastructureService } from '../../infrastructure.service';
import { recordAuthActivity } from '../../../../../packages/security/src/auth-activity';

@Controller('auth')
@UseGuards(CsrfGuard)
export class SocialLoginController {
  constructor(
    @Inject(SocialLoginService) private readonly social: SocialLoginService,
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}
  private qr(
    req: Request,
    res: Response,
    result: Awaited<ReturnType<SocialLoginService['start']>>,
  ) {
    res.cookie(WECHAT_FLOW_COOKIE, result.browser, {
      ...this.security.cookieOptions(req),
      maxAge: 600000,
    });
    return result.qr;
  }
  private async respond(
    req: Request,
    res: Response,
    pending: ReturnType<SocialLoginService['register']>,
  ) {
    try {
      const result = await pending;
      if (!('token' in result)) return result;
      await recordAuthActivity(
        this.infra.database,
        'LOGIN',
        'WECHAT',
        result.user.username,
        'SUCCEEDED',
      );
      this.security.setSession(req, res, result.token, result.expiresAt);
      return { user: result.user };
    } catch (error) {
      await recordAuthActivity(this.infra.database, 'LOGIN', 'WECHAT', '', 'FAILED', 'AUTH_FAILED');
      throw error;
    }
  }
  @Post('wechat/start') async start(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    parse(z.object({}).strict(), body);
    return this.qr(req, res, await this.social.start(req));
  }
  @Post('wechat/bind/start') @UseGuards(SessionGuard) async bindStart(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    parse(z.object({}).strict(), body);
    return this.qr(req, res, await this.social.start(req, req.identity));
  }
  @Post('wechat/test/claim') async claim(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.qr(req, res, await this.social.claim(req, body));
  }
  @Get('wechat/callback') @Header('Referrer-Policy', 'no-referrer') async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query() query: unknown,
  ) {
    const result = await this.social.callback(req, query);
    if (result.session) {
      await recordAuthActivity(
        this.infra.database,
        'LOGIN',
        'WECHAT',
        result.session.user.username,
        'SUCCEEDED',
      );
      this.security.setSession(req, res, result.session.token, result.session.expiresAt);
    } else if (result.redirect.includes('error='))
      await recordAuthActivity(this.infra.database, 'LOGIN', 'WECHAT', '', 'FAILED', 'AUTH_FAILED');
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(303, result.redirect);
  }
  @Get('wechat/flow') flow(@Req() req: Request) {
    return this.social.flow(req);
  }
  @Post('wechat/cancel') cancel(@Req() req: Request) {
    return this.social.cancel(req);
  }
  @Post('wechat/link') async link(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(req, res, this.social.link(req, body));
  }
  @Post('wechat/register-code') registrationCode(@Req() req: Request, @Body() body: unknown) {
    return this.social.registrationCode(req, body);
  }
  @Post('wechat/register-phone-code') phoneRegistrationCode(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    return this.social.phoneRegistrationCode(req, body);
  }
  @Post('wechat/register') async register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(req, res, this.social.register(req, body));
  }
  @Get('identities/wechat') @UseGuards(SessionGuard) identity(@Req() req: AuthRequest) {
    return this.social.identityView(req.identity);
  }
}

@Controller('admin/social-login/wechat')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminSocialLoginController {
  constructor(@Inject(SocialLoginService) private readonly social: SocialLoginService) {}
  @Get() view() {
    return this.social.view();
  }
  @Patch() save(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.social.save(req.identity, body);
  }
  @Post('enabled') enabled(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.social.enabled(req.identity, body);
  }
  @Post('test') test(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.social.test(req.identity, body);
  }
  @Get('test/:id') testStatus(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.social.testStatus(req.identity, id);
  }
}
