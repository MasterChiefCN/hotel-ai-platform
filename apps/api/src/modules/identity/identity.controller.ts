import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { InfrastructureService } from '../../infrastructure.service';
import { userSelect, uuid } from '../validation';
import { IdentityService } from './identity.service';
import { RecoveryService } from './recovery.service';
import { CsrfGuard, SecurityService, SessionGuard, type AuthRequest } from './security.service';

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
    this.security.setSession(req, res, result.token, result.expiresAt);
    return { user: result.user };
  }
  @Get('options') options() {
    return this.identity.options();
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
      await this.identity.register(body, req.ip ?? '', req.get('user-agent')),
    );
  }
  @Post('login') @HttpCode(200) async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const result = await this.identity.login(body, req.ip ?? '', req.get('user-agent'));
    return 'token' in result ? this.respond(req, res, result) : result;
  }
  @Post('login/verify') @HttpCode(200) async verifyLogin(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(
      req,
      res,
      await this.identity.verifyLogin(body, req.ip ?? '', req.get('user-agent')),
    );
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
      where: { userId: req.identity.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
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
  @Post('password') @HttpCode(200) @UseGuards(SessionGuard) async password(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    return this.respond(req, res, await this.identity.changePassword(req, body));
  }
}
