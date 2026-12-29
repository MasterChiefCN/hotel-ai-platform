import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Session, User } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { InfrastructureService } from '../../infrastructure.service';
import { keyedHash, randomToken, safeEqual, tokenHash } from '../../../../../packages/security/src';
import { PROMOTION_COOKIE } from '../../../../../packages/promotion/src/referral';
import { sessionExpired, sessionValidity } from '../../../../../packages/security/src/session';

export type AuthRequest = Request & { identity: { user: User; session: Session } };
export const SESSION_COOKIE = 'hotel_session';
const CSRF_COOKIE = 'hotel_csrf';
// 浏览器限制持久 Cookie 的保存时间，服务端会话本身没有固定期限。
const sessionCookieMaxAge = 400 * 86400000;

export function cookie(req: Request, name: string): string {
  const part = req.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`));
  return part?.slice(name.length + 1) ?? '';
}

@Injectable()
export class SecurityService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  private allowedOrigins(
    configured: string[] = [this.infra.env.WEB_ORIGIN, this.infra.env.ADMIN_ORIGIN],
  ) {
    const origins = new Set(configured);
    if (this.infra.env.NODE_ENV !== 'production') {
      for (const origin of [...origins]) {
        const url = new URL(origin);
        if (url.hostname === 'localhost') {
          url.hostname = '127.0.0.1';
          origins.add(url.origin);
        }
      }
    }
    return origins;
  }
  cookieOptions(req: Request) {
    // 反代可把 HTTPS 转成容器内 HTTP；以已配置的公网入口选择 Cookie 属性。
    // 固定客户端标记只选择配置，不参与来源白名单或任何授权判断。
    const origin = req.get('origin');
    const publicOrigin =
      origin && this.allowedOrigins().has(origin)
        ? origin
        : req.get('x-hotel-client') === 'admin'
          ? this.infra.env.ADMIN_ORIGIN
          : this.infra.env.WEB_ORIGIN;
    return this.sessionCookieOptions(publicOrigin);
  }
  adminSessionCookieOptions() {
    return this.sessionCookieOptions(this.infra.env.ADMIN_ORIGIN);
  }
  private sessionCookieOptions(origin: string) {
    return {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax' as const,
      path: '/api/v1',
    };
  }
  setSession(req: Request, res: Response, token: string, adminHandoff = false) {
    const options = adminHandoff ? this.adminSessionCookieOptions() : this.cookieOptions(req);
    res.cookie(SESSION_COOKIE, token, { ...options, maxAge: sessionCookieMaxAge });
    res.clearCookie(CSRF_COOKIE, options);
    if (cookie(req, PROMOTION_COOKIE)) res.clearCookie(PROMOTION_COOKIE, options);
  }
  clearSession(req: Request, res: Response) {
    res.clearCookie(SESSION_COOKIE, this.cookieOptions(req));
    res.clearCookie(CSRF_COOKIE, this.cookieOptions(req));
  }
  csrf(req: Request, res: Response) {
    const current = cookie(req, CSRF_COOKIE);
    res.setHeader('Cache-Control', 'no-store');
    // 同一会话的有效凭证保持稳定，避免其他页面的 GET 覆盖正在提交的 Cookie。
    if (this.validCsrf(req, current)) return { csrfToken: current };
    const payload = `${randomToken()}.${Date.now()}`;
    const signature = keyedHash(
      this.infra.env.CHANNEL_ENCRYPTION_KEY,
      'csrf',
      `${tokenHash(cookie(req, SESSION_COOKIE))}.${payload}`,
    );
    const token = `${payload}.${signature}`;
    res.cookie(CSRF_COOKIE, token, { ...this.cookieOptions(req), maxAge: 3600000 });
    return { csrfToken: token };
  }
  private validCsrf(req: Request, token: string) {
    const parts = token.split('.');
    const [nonce, timestamp, signature] = parts;
    const age = Date.now() - Number(timestamp);
    if (
      parts.length !== 3 ||
      !nonce ||
      !signature ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > 3600000
    )
      return false;
    const expected = keyedHash(
      this.infra.env.CHANNEL_ENCRYPTION_KEY,
      'csrf',
      `${tokenHash(cookie(req, SESSION_COOKIE))}.${nonce}.${timestamp}`,
    );
    return safeEqual(signature, expected);
  }
  checkCsrf(req: Request) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    if (req.method === 'POST' && req.path === '/api/v1/auth/admin-console/redeem') {
      // 跨域表单使用一次性凭证，仅允许用户端来源提交到后台代理。
      if (
        req.get('x-hotel-client') !== 'admin' ||
        !this.allowedOrigins([this.infra.env.WEB_ORIGIN]).has(req.get('origin') ?? '') ||
        !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.get('content-type') ?? '')
      )
        throw new ForbiddenException('请从用户控制台进入管理后台');
      return;
    }
    const allowed = this.allowedOrigins();
    const token = req.get('x-csrf-token') ?? '';
    if (!allowed.has(req.get('origin') ?? ''))
      throw new ForbiddenException(
        '访问地址未获允许，请在部署配置中设置与浏览器地址栏一致的用户端或后台访问地址（协议、域名/IP、端口）',
      );
    const isReferenceUpload =
      req.method === 'POST' &&
      /^multipart\/form-data;\s*boundary=/i.test(req.get('content-type') ?? '') &&
      ([
        '/api/v1/generations/references',
        '/api/v1/materials',
        '/api/v1/admin/ota/rule-assets',
        '/api/v1/admin/announcements/assets',
        '/api/v1/admin/customer-support',
        '/api/v1/admin/home-cases',
        '/api/v1/admin/promotion/mall/products/save',
        '/api/v1/admin/hotel-suppliers/save',
        '/api/v1/admin/hotel-suppliers/import',
        // 卡面图的路径里带模板标识与位置，只能按模式放行。
      ].includes(req.path) ||
        /^\/api\/v1\/admin\/visual-factory\/templates\/[\da-f-]{36}\/covers\/(before|after)$/.test(
          req.path,
        ));
    if (!isReferenceUpload && !/^application\/json(?:;|$)/i.test(req.get('content-type') ?? ''))
      throw new ForbiddenException('请求必须使用 JSON');
    if (!token || !safeEqual(token, cookie(req, CSRF_COOKIE)))
      throw new ForbiddenException(
        'CSRF Cookie 缺失或不匹配，请刷新页面；若仍失败，请检查部署访问地址的 HTTP/HTTPS 设置',
      );
    if (!this.validCsrf(req, token)) throw new ForbiddenException('CSRF 凭证无效，请刷新后重试');
  }
  async authenticate(req: AuthRequest, res?: Response) {
    const token = cookie(req, SESSION_COOKIE);
    if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) throw new UnauthorizedException('请先登录');
    const session = await this.infra.database.session.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { user: true },
    });
    const policy = await this.infra.database.platformSettings.findUnique({
      where: { id: 'default' },
    });
    const now = new Date();
    if (
      !session ||
      session.revokedAt ||
      sessionExpired(session, now) ||
      session.user.status !== 'ACTIVE' ||
      session.authPolicyVersion !== policy?.authPolicyVersion
    )
      throw new UnauthorizedException('会话已失效，请重新登录');
    // 旧会话首次访问立即升级。后续随最近活动记录刷新同一凭证，保留 CSRF 绑定。
    if (session.expiresAt || now.getTime() - session.lastSeenAt.getTime() > 60000) {
      const updated = await this.infra.database.session.updateMany({
        where: {
          id: session.id,
          tokenHash: session.tokenHash,
          authPolicyVersion: session.authPolicyVersion,
          revokedAt: null,
          ...sessionValidity(now),
        },
        data: { lastSeenAt: now, expiresAt: null },
      });
      if (!updated.count) throw new UnauthorizedException('会话已失效，请重新登录');
      session.expiresAt = null;
      session.lastSeenAt = now;
      if (res && !res.headersSent)
        res.cookie(SESSION_COOKIE, token, {
          ...this.cookieOptions(req),
          maxAge: sessionCookieMaxAge,
        });
    }
    req.identity = { user: session.user, session };
  }
  async limit(scope: string, value: string, maximum: number, seconds: number) {
    const key = keyedHash(this.infra.env.CHANNEL_ENCRYPTION_KEY, `rate:${scope}`, value);
    const resetAt = new Date(Date.now() + seconds * 1000);
    const rows = await this.infra.database.$queryRaw<{ count: number }[]>`
      INSERT INTO "AuthRateLimit" (key, count, "resetAt") VALUES (${key}, 1, ${resetAt})
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN "AuthRateLimit"."resetAt" <= now() THEN 1 ELSE "AuthRateLimit".count + 1 END,
        "resetAt" = CASE WHEN "AuthRateLimit"."resetAt" <= now() THEN EXCLUDED."resetAt" ELSE "AuthRateLimit"."resetAt" END
      RETURNING count`;
    if (randomInt(100) === 0)
      await this.infra.database.authRateLimit.deleteMany({
        where: { resetAt: { lt: new Date() } },
      });
    if ((rows[0]?.count ?? maximum + 1) > maximum)
      throw new HttpException('操作过于频繁，请稍后再试', 429);
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}
  canActivate(context: ExecutionContext) {
    this.security.checkCsrf(context.switchToHttp().getRequest<Request>());
    return true;
  }
}
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}
  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    await this.security.authenticate(http.getRequest<AuthRequest>(), http.getResponse<Response>());
    return true;
  }
}
@Injectable()
export class PlatformGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (context.switchToHttp().getRequest<AuthRequest>().identity.user.platformRole !== 'ADMIN')
      throw new ForbiddenException('需要平台管理员权限');
    return true;
  }
}
