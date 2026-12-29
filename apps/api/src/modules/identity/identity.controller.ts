import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Redirect,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { parse, userSelect, uuid } from '../validation';
import { IdentityService } from './identity.service';
import { RecoveryService } from './recovery.service';
import {
  CsrfGuard,
  PlatformGuard,
  SecurityService,
  SESSION_COOKIE,
  SessionGuard,
  cookie,
  type AuthRequest,
} from './security.service';
import { PROMOTION_COOKIE } from '../../../../../packages/promotion/src/referral';
import { sessionValidity } from '../../../../../packages/security/src/session';

const adminHandoffCookie = 'hotel_admin_handoff';
const adminHandoffPath = '/api/v1/auth/admin-console/redeem';
const handoffCode = z.string().regex(/^[\w-]{43}$/);

@Controller('auth')
@UseGuards(CsrfGuard)
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(RecoveryService) private readonly recovery: RecoveryService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
  ) {}
  private respond(
    req: Request,
    res: Response,
    result: Awaited<ReturnType<IdentityService['register']>>,
  ) {
    this.security.setSession(req, res, result.token);
    return { user: result.user };
  }
  @Get('options') options() {
    return this.identity.options();
  }
  @Get('user-console') @Redirect() userConsole() {
    return { url: new URL('/dashboard/agent', this.infra.env.WEB_ORIGIN).href };
  }
  @Post('admin-console')
  @HttpCode(200)
  @UseGuards(SessionGuard, PlatformGuard)
  @Header('Cache-Control', 'no-store')
  adminConsole(@Req() req: AuthRequest) {
    return this.identity.issueAdminHandoff(req);
  }
  @Post('admin-console/redeem')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  acceptAdminHandoff(@Res() res: Response, @Body() body: unknown) {
    const { code } = parse(z.object({ code: handoffCode }).strict(), body);
    res.cookie(adminHandoffCookie, code, { ...this.adminHandoffCookieOptions(), maxAge: 60_000 });
    res.redirect(303, adminHandoffPath);
  }
  @Get('admin-console/redeem')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async redeemAdminConsole(@Req() req: Request, @Res() res: Response) {
    if (req.get('x-hotel-client') !== 'admin')
      throw new ForbiddenException('请从用户控制台进入管理后台');
    res.clearCookie(adminHandoffCookie, this.adminHandoffCookieOptions());
    const session = await this.identity.redeemAdminHandoff(
      cookie(req, adminHandoffCookie),
      cookie(req, SESSION_COOKIE),
      req.get('user-agent'),
    );
    if (session) this.security.setSession(req, res, session.token, true);
    res.redirect(303, '/');
  }
  private adminHandoffCookieOptions() {
    return {
      ...this.security.adminSessionCookieOptions(),
      path: adminHandoffPath,
    };
  }
  @Get('csrf') csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.security.csrf(req, res);
  }
  @Post('setup') async setup(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(
      req,
      res,
      await this.identity.setup(body, req.ip ?? '', req.get('user-agent')),
    );
  }
  @Post('register-code') @HttpCode(200) code(@Req() req: Request, @Body() body: unknown) {
    return this.identity.registrationCode(body, req.ip ?? '');
  }
  @Post('register') async register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(
      req,
      res,
      await this.identity.register(
        body,
        req.ip ?? '',
        req.get('user-agent'),
        cookie(req, PROMOTION_COOKIE),
      ),
    );
  }
  @Post('login') @HttpCode(200) async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const result = await this.identity.login(body, req.ip ?? '', req.get('user-agent'));
    return this.respond(req, res, result);
  }
  @Get('me') @UseGuards(SessionGuard) me(@Req() req: AuthRequest) {
    return this.infra.database.user.findUniqueOrThrow({
      where: { id: req.identity.user.id },
      select: userSelect,
    });
  }
  @Post('password/recovery') @HttpCode(200) recoveryCode(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    return this.recovery.request(body, req.ip ?? '');
  }
  @Post('password/reset') @HttpCode(200) async resetPassword(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const result = await this.recovery.reset(body, req.ip ?? '');
    this.security.clearSession(req, res);
    return result;
  }
  @Post('logout') @HttpCode(200) @UseGuards(SessionGuard) async logout(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.infra.database.session.updateMany({
      where: { id: req.identity.session.id, userId: req.identity.user.id },
      data: { revokedAt: new Date() },
    });
    this.security.clearSession(req, res);
    return { message: '已退出登录' };
  }
  @Get('sessions') @UseGuards(SessionGuard) async sessions(@Req() req: AuthRequest) {
    const sessions = await this.infra.database.session.findMany({
      where: { userId: req.identity.user.id, revokedAt: null, ...sessionValidity() },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        lastSeenAt: true,
        userAgent: true,
        authMethod: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map((session) => ({
      ...session,
      current: session.id === req.identity.session.id,
    }));
  }
  @Delete('sessions/:id') @UseGuards(SessionGuard) async revoke(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.infra.database.session.updateMany({
      where: { id: uuid(id), userId: req.identity.user.id },
      data: { revokedAt: new Date() },
    });
    if (id === req.identity.session.id) this.security.clearSession(req, res);
    return { message: '会话已吊销' };
  }
  @Post('sessions/revoke-others') @HttpCode(200) @UseGuards(SessionGuard) async revokeOthers(
    @Req() req: AuthRequest,
  ) {
    await this.infra.database.session.updateMany({
      where: {
        userId: req.identity.user.id,
        id: { not: req.identity.session.id },
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    return { message: '已退出其他设备' };
  }
  @Post('email/code') @HttpCode(200) @UseGuards(SessionGuard) bindCode(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.identity.bindCode(req, body);
  }
  @Post('email/verify') @HttpCode(200) @UseGuards(SessionGuard) bind(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.identity.bind(req, body);
  }
  @Post('phone/code') @HttpCode(200) @UseGuards(SessionGuard) phoneCode(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.identity.phoneCode(req, body);
  }
  @Post('phone/verify') @HttpCode(200) @UseGuards(SessionGuard) bindPhone(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.identity.bindPhone(req, body);
  }
  @Post('password') @HttpCode(200) @UseGuards(SessionGuard) async password(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(req, res, await this.identity.changePassword(req, body));
  }
}
