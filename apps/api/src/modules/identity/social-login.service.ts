import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { OAuthTransaction, Prisma, User } from '@prisma/client';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  keyedHash,
  randomToken,
  safeEqual,
  tokenHash,
  verifyPassword,
} from '../../../../../packages/security/src';
import { queueRecoveryMail } from '../../../../../packages/mail/src/recovery';
import { normalizeBaseUrl } from '../../../../../packages/providers/src/transport';
import { emailSchema, parse, passwordSchema, usernameSchema, uuid } from '../validation';
import { IdentityService } from './identity.service';
import { cookie, SecurityService, SESSION_COOKIE, type AuthRequest } from './security.service';
import { VerificationService } from './verification.service';
import { WechatLoginTransport } from './wechat.transport';

export const WECHAT_FLOW_COOKIE = 'hotel_wechat_flow';
const token = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const code = z.string().regex(/^\d{6}$/);
const password = z.string().min(1).max(128);
const proof = z.object({ revision: z.number().int().positive(), currentPassword: password });
const unavailable = '微信认证已失效或状态已变化，请重新扫码';
type Tx = Prisma.TransactionClient;
type Actor = AuthRequest['identity'];
type SessionResult = Awaited<ReturnType<IdentityService['createSession']>>;

@Injectable()
export class SocialLoginService {
  private dummyPassword?: Promise<string>;
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(VerificationService) private readonly verification: VerificationService,
    @Inject(WechatLoginTransport) private readonly transport: WechatLoginTransport,
  ) {}
  private get key() {
    return this.infra.env.CHANNEL_ENCRYPTION_KEY;
  }
  private get callbackUrl() {
    return `${this.infra.env.WEB_ORIGIN}/api/v1/auth/wechat/callback`;
  }
  private async settings(tx: Tx = this.infra.database) {
    return tx.socialLoginSettings.findUniqueOrThrow({ where: { id: 'wechat' } });
  }
  private async actor(tx: Tx, actor: Actor) {
    const policy = await this.identity.lockPolicy(tx);
    const session = await tx.session.findUnique({
      where: { id: actor.session.id },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.userId !== actor.user.id ||
      session.user.status !== 'ACTIVE' ||
      session.user.passwordHash !== actor.user.passwordHash ||
      session.authPolicyVersion !== policy.authPolicyVersion ||
      (policy.emailRequired && !session.emailMfaVerified)
    )
      throw new ForbiddenException('账号状态或会话已变化，请重新登录');
    return { policy, user: session.user };
  }
  private async administrator(tx: Tx, actor: Actor, revision?: number) {
    const { policy, user } = await this.actor(tx, actor);
    if (user.platformRole !== 'ADMIN') throw new ForbiddenException('需要平台管理员权限');
    const settings = await this.settings(tx);
    if (revision !== undefined && settings.revision !== revision)
      throw new ConflictException('微信登录配置已变化，请刷新后重试');
    return { settings, policy };
  }
  private async confirm(actor: Actor, value: string) {
    await this.security.limit('social-config', actor.user.id, 20, 3600);
    if (!(await verifyPassword(actor.user.passwordHash, value)))
      throw new BadRequestException('当前管理员密码错误');
  }
  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    targetId: string,
    detail: Prisma.InputJsonObject = {},
  ) {
    await tx.auditLog.create({
      data: { actorId, action, targetType: 'WechatLogin', targetId, detail },
    });
  }
  private publicCallback() {
    if (this.infra.env.NODE_ENV !== 'production') return;
    const url = new URL(this.infra.env.WEB_ORIGIN);
    try {
      normalizeBaseUrl(url.origin);
      if (isIP(url.hostname) || !url.hostname.includes('.')) throw new Error();
    } catch {
      throw new BadRequestException('真实微信授权需要正确配置用户端 HTTPS 公网域名');
    }
  }
  async view() {
    const s = await this.settings();
    return {
      enabled: s.enabled,
      configured: Boolean(s.appId && s.encryptedSecret),
      revision: s.revision,
      appId: s.appId,
      hasSecret: Boolean(s.encryptedSecret),
      testedAt: s.testedAt,
      callbackUrl: this.callbackUrl,
      callbackDomain: new URL(this.callbackUrl).hostname,
    };
  }
  async save(actor: Actor, input: unknown) {
    const data = parse(
      proof
        .extend({
          appId: z.string().regex(/^wx[a-zA-Z0-9]{16}$/),
          appSecret: z
            .string()
            .regex(/^[a-zA-Z0-9]{32}$/)
            .optional(),
        })
        .strict(),
      input,
    );
    await this.confirm(actor, data.currentPassword);
    await this.infra.database.$transaction(async (tx) => {
      const { settings: old } = await this.administrator(tx, actor, data.revision);
      if (old.enabled) throw new BadRequestException('请先停用微信登录，再修改配置');
      if (data.appId !== old.appId && (await tx.externalIdentity.count()))
        throw new ConflictException('已有微信关联，不能更换 AppID');
      if (!data.appSecret && (!old.encryptedSecret || data.appId !== old.appId))
        throw new BadRequestException('请填写 AppSecret');
      await tx.socialLoginSettings.update({
        where: { id: 'wechat' },
        data: {
          appId: data.appId,
          encryptedSecret: data.appSecret
            ? encryptSecret(data.appSecret, this.key, `social:wechat:${data.appId}`)
            : old.encryptedSecret,
          testedAt: null,
          revision: { increment: 1 },
        },
      });
      await this.audit(tx, actor.user.id, 'social.config', 'wechat', {
        secretChanged: Boolean(data.appSecret),
      });
    });
    return this.view();
  }
  async enabled(actor: Actor, input: unknown) {
    const data = parse(proof.extend({ enabled: z.boolean() }).strict(), input);
    await this.confirm(actor, data.currentPassword);
    await this.infra.database.$transaction(async (tx) => {
      const { settings } = await this.administrator(tx, actor, data.revision);
      if (data.enabled && (!settings.testedAt || !settings.encryptedSecret))
        throw new BadRequestException('请先保存配置并通过扫码验证');
      if (data.enabled) this.publicCallback();
      await tx.socialLoginSettings.update({
        where: { id: 'wechat' },
        data: { enabled: data.enabled, revision: { increment: 1 } },
      });
      await this.audit(tx, actor.user.id, 'social.enabled', 'wechat', { enabled: data.enabled });
    });
    return this.view();
  }
  private async cleanup(tx: Tx) {
    await tx.oAuthTransaction.deleteMany({
      where: { expiresAt: { lt: new Date(Date.now() - 86400000) } },
    });
  }
  async test(actor: Actor, input: unknown) {
    const data = parse(proof.strict(), input);
    await this.confirm(actor, data.currentPassword);
    this.publicCallback();
    const ticket = randomToken();
    const flow = await this.infra.database.$transaction(async (tx) => {
      const { settings, policy } = await this.administrator(tx, actor, data.revision);
      if (!settings.encryptedSecret || settings.enabled)
        throw new BadRequestException('请先保存并停用微信登录配置');
      await tx.socialLoginSettings.update({ where: { id: 'wechat' }, data: { testedAt: null } });
      await this.cleanup(tx);
      const created = await tx.oAuthTransaction.create({
        data: {
          stateHash: tokenHash(randomToken()),
          handoffHash: tokenHash(ticket),
          sessionHash: tokenHash(''),
          purpose: 'TEST',
          appId: settings.appId,
          configRevision: settings.revision,
          policyVersion: policy.authPolicyVersion,
          pendingUserId: actor.user.id,
          actorSessionId: actor.session.id,
          credentialHash: tokenHash(actor.user.passwordHash),
          expiresAt: new Date(Date.now() + 600000),
        },
      });
      await this.audit(tx, actor.user.id, 'social.test-start', created.id);
      return created;
    });
    return { id: flow.id, launchUrl: `${this.infra.env.WEB_ORIGIN}/login/wechat#test=${ticket}` };
  }
  async testStatus(actor: Actor, id: string) {
    uuid(id);
    const flow = await this.infra.database.oAuthTransaction.findFirst({
      where: { id, purpose: 'TEST', pendingUserId: actor.user.id },
    });
    if (!flow) throw new NotFoundException('测试不存在');
    return {
      state: flow.expiresAt <= new Date() && flow.state !== 'DONE' ? 'FAILED' : flow.state,
      error: flow.expiresAt <= new Date() && flow.state !== 'DONE' ? 'EXPIRED' : flow.error,
      expiresAt: flow.expiresAt,
    };
  }
  private async testActor(tx: Tx, flow: OAuthTransaction) {
    const session = flow.actorSessionId
      ? await tx.session.findUnique({ where: { id: flow.actorSessionId }, include: { user: true } })
      : null;
    if (
      !session ||
      session.userId !== flow.pendingUserId ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE' ||
      session.user.platformRole !== 'ADMIN' ||
      tokenHash(session.user.passwordHash) !== flow.credentialHash ||
      session.authPolicyVersion !== flow.policyVersion
    )
      throw new ForbiddenException('发起测试的管理员会话已失效');
  }
  async claim(req: Request, input: unknown) {
    const { ticket } = parse(z.object({ ticket: token }).strict(), input);
    await this.security.limit('social-claim-ip', req.ip ?? '', 30, 3600);
    const browser = randomToken(),
      state = randomToken();
    const qr = await this.infra.database.$transaction(async (tx) => {
      const policy = await this.identity.lockPolicy(tx);
      const s = await this.settings(tx);
      const flow = await tx.oAuthTransaction.findUnique({
        where: { handoffHash: tokenHash(ticket) },
      });
      if (
        !flow ||
        flow.state !== 'CREATED' ||
        flow.expiresAt <= new Date() ||
        flow.configRevision !== s.revision ||
        flow.policyVersion !== policy.authPolicyVersion
      )
        throw new BadRequestException(unavailable);
      await this.testActor(tx, flow);
      await tx.oAuthTransaction.update({
        where: { id: flow.id },
        data: {
          handoffHash: null,
          browserHash: tokenHash(browser),
          stateHash: tokenHash(state),
          sessionHash: tokenHash(cookie(req, SESSION_COOKIE)),
        },
      });
      return { appId: s.appId, callbackUrl: this.callbackUrl, state };
    });
    return { browser, qr };
  }
  private async read(req: Request, tx: Tx = this.infra.database) {
    const browser = cookie(req, WECHAT_FLOW_COOKIE);
    if (!token.safeParse(browser).success) throw new BadRequestException(unavailable);
    const flow = await tx.oAuthTransaction.findUnique({
      where: { browserHash: tokenHash(browser) },
    });
    if (!flow || !safeEqual(flow.sessionHash, tokenHash(cookie(req, SESSION_COOKIE))))
      throw new BadRequestException(unavailable);
    return flow;
  }
  private async checked(tx: Tx, req: Request, states: string[]) {
    const policy = await this.identity.lockPolicy(tx);
    const settings = await this.settings(tx);
    const flow = await this.read(req, tx);
    if (
      flow.expiresAt <= new Date() ||
      !states.includes(flow.state) ||
      flow.policyVersion !== policy.authPolicyVersion ||
      flow.configRevision !== settings.revision ||
      flow.appId !== settings.appId ||
      (!settings.enabled && flow.purpose !== 'TEST')
    )
      throw new BadRequestException(unavailable);
    if (flow.purpose === 'BIND') {
      const session = flow.actorSessionId
        ? await tx.session.findUnique({
            where: { id: flow.actorSessionId },
            include: { user: true },
          })
        : null;
      if (
        !session ||
        session.userId !== flow.pendingUserId ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        session.user.status !== 'ACTIVE' ||
        tokenHash(session.user.passwordHash) !== flow.credentialHash ||
        session.authPolicyVersion !== policy.authPolicyVersion ||
        (policy.emailRequired && !session.emailMfaVerified)
      )
        throw new BadRequestException(unavailable);
    }
    return { flow, policy, settings };
  }
  async start(req: Request, actor?: Actor) {
    await this.security.limit('social-start-ip', req.ip ?? '', 60, 3600);
    const browser = randomToken(),
      state = randomToken();
    const qr = await this.infra.database.$transaction(async (tx) => {
      const policy = await this.identity.lockPolicy(tx);
      const s = await this.settings(tx);
      if (!s.enabled || !s.encryptedSecret || !s.testedAt)
        throw new BadRequestException('微信登录尚未启用');
      if (actor) await this.actor(tx, actor);
      else {
        const current = await tx.session.findUnique({
          where: { tokenHash: tokenHash(cookie(req, SESSION_COOKIE)) },
        });
        if (current && !current.revokedAt && current.expiresAt > new Date())
          throw new BadRequestException('请先退出当前账号，或在账号设置中关联微信');
      }
      if (
        actor &&
        (await tx.externalIdentity.findUnique({
          where: { userId_provider: { userId: actor.user.id, provider: 'wechat' } },
        }))
      )
        throw new ConflictException('当前账号已关联微信');
      await this.cleanup(tx);
      const oldBrowser = cookie(req, WECHAT_FLOW_COOKIE);
      if (token.safeParse(oldBrowser).success)
        await tx.oAuthTransaction.updateMany({
          where: {
            browserHash: tokenHash(oldBrowser),
            state: { in: ['CREATED', 'EXCHANGING', 'IDENTIFIED', 'EMAIL'] },
          },
          data: { state: 'CANCELLED' },
        });
      await tx.oAuthTransaction.create({
        data: {
          stateHash: tokenHash(state),
          browserHash: tokenHash(browser),
          sessionHash: tokenHash(cookie(req, SESSION_COOKIE)),
          purpose: actor ? 'BIND' : 'LOGIN',
          appId: s.appId,
          configRevision: s.revision,
          policyVersion: policy.authPolicyVersion,
          pendingUserId: actor?.user.id,
          actorSessionId: actor?.session.id,
          credentialHash: actor ? tokenHash(actor.user.passwordHash) : null,
          expiresAt: new Date(Date.now() + 600000),
        },
      });
      return { appId: s.appId, callbackUrl: this.callbackUrl, state };
    });
    return { browser, qr };
  }
  async flow(req: Request) {
    const flow = await this.read(req);
    const [s, policy, smtp, user] = await Promise.all([
      this.settings(),
      this.infra.database.platformSettings.findUniqueOrThrow({ where: { id: 'default' } }),
      this.infra.database.smtpSettings.findUnique({ where: { id: 'default' } }),
      flow.pendingUserId
        ? this.infra.database.user.findUnique({ where: { id: flow.pendingUserId } })
        : null,
    ]);
    const invalid =
      flow.expiresAt <= new Date() ||
      flow.configRevision !== s.revision ||
      flow.policyVersion !== policy.authPolicyVersion ||
      (!s.enabled && flow.purpose !== 'TEST');
    return {
      state: invalid ? 'FAILED' : flow.state,
      purpose: flow.purpose,
      expiresAt: flow.expiresAt,
      linked: Boolean(flow.externalIdentityId),
      emailRequired: Boolean(smtp?.enabled),
      needsEmail: Boolean(smtp?.enabled && !user?.email),
      email: flow.email ?? user?.email ?? null,
      mode: flow.mode,
      error: invalid ? 'EXPIRED' : flow.error,
    };
  }
  async cancel(req: Request) {
    const flow = await this.read(req);
    await this.infra.database.oAuthTransaction.updateMany({
      where: { id: flow.id, state: { not: 'DONE' } },
      data: { state: 'CANCELLED' },
    });
    return { message: '已取消微信认证' };
  }
  private subjectHash(appId: string, openid: string) {
    return keyedHash(this.key, `social:wechat:${appId}`, openid);
  }
  private async bind(tx: Tx, flow: OAuthTransaction, user: User) {
    if (!flow.subjectHash || !flow.encryptedSubject) throw new BadRequestException(unavailable);
    const existing = await tx.externalIdentity.findUnique({
      where: {
        provider_appId_subjectHash: {
          provider: 'wechat',
          appId: flow.appId,
          subjectHash: flow.subjectHash,
        },
      },
    });
    const owned = await tx.externalIdentity.findUnique({
      where: { userId_provider: { userId: user.id, provider: 'wechat' } },
    });
    if ((existing && existing.userId !== user.id) || (owned && owned.id !== existing?.id))
      throw new ConflictException('微信或平台账号已有其他关联');
    if (existing) return existing.id;
    const id = randomUUID();
    const plaintext = decryptSecret(flow.encryptedSubject, this.key, `social-flow:${flow.id}`);
    await tx.externalIdentity.create({
      data: {
        id,
        userId: user.id,
        appId: flow.appId,
        subjectHash: flow.subjectHash,
        encryptedSubject: encryptSecret(plaintext, this.key, `social-identity:${id}`),
      },
    });
    await this.audit(tx, user.id, 'social.link', id);
    const smtp = await tx.smtpSettings.findUnique({ where: { id: 'default' } });
    if (smtp && user.email && user.emailVerifiedAt)
      await queueRecoveryMail(tx, this.key, {
        to: user.email,
        subject: '智宿AI 微信关联成功',
        text: '你的智宿AI账号已关联微信，可使用微信登录。若非本人操作，请立即修改平台密码并联系管理员。',
      });
    return id;
  }
  private async complete(
    tx: Tx,
    req: Request,
    flow: OAuthTransaction,
    user: User,
    mfa: boolean,
    link: boolean,
  ) {
    if (
      user.status !== 'ACTIVE' ||
      (flow.credentialHash && flow.credentialHash !== tokenHash(user.passwordHash))
    )
      throw new UnauthorizedException('账号状态或密码已变化，请重新认证');
    let identityId: string;
    if (link) identityId = await this.bind(tx, flow, user);
    else {
      const linked = flow.externalIdentityId
        ? await tx.externalIdentity.findUnique({ where: { id: flow.externalIdentityId } })
        : null;
      if (
        !linked ||
        linked.userId !== user.id ||
        linked.appId !== flow.appId ||
        linked.subjectHash !== flow.subjectHash
      )
        throw new BadRequestException(unavailable);
      identityId = linked.id;
    }
    const result = await this.identity.createSession(
      tx,
      user,
      flow.policyVersion,
      mfa,
      req.get('user-agent'),
      identityId,
    );
    await tx.oAuthTransaction.update({
      where: { id: flow.id },
      data: {
        state: 'DONE',
        externalIdentityId: identityId,
        pendingUserId: user.id,
        encryptedSubject: null,
        sessionHash: tokenHash(result.token),
        verificationId: null,
      },
    });
    if (flow.purpose === 'BIND' && flow.actorSessionId)
      await tx.session.updateMany({
        where: { id: flow.actorSessionId, userId: user.id },
        data: { revokedAt: new Date() },
      });
    await this.audit(tx, user.id, 'social.login', flow.id);
    return result;
  }
  async callback(
    req: Request,
    input: unknown,
  ): Promise<{ redirect: string; session?: SessionResult }> {
    let ownId: string | undefined;
    try {
      const data = parse(
        z
          .object({
            state: token,
            code: z
              .string()
              .regex(/^[a-zA-Z0-9_-]{1,512}$/)
              .optional(),
          })
          .strict(),
        input,
      );
      const snapshot = await this.infra.database.$transaction(async (tx) => {
        const current = await this.checked(tx, req, ['CREATED']);
        if (!safeEqual(current.flow.stateHash, tokenHash(data.state)))
          throw new BadRequestException(unavailable);
        ownId = current.flow.id;
        if (!data.code) throw new BadRequestException('已取消微信授权');
        if (current.flow.purpose === 'TEST') await this.testActor(tx, current.flow);
        await tx.oAuthTransaction.update({ where: { id: ownId }, data: { state: 'EXCHANGING' } });
        return current;
      });
      const subject = await this.transport.exchange(
        snapshot.settings.appId,
        decryptSecret(
          snapshot.settings.encryptedSecret!,
          this.key,
          `social:wechat:${snapshot.settings.appId}`,
        ),
        data.code!,
      );
      return await this.infra.database.$transaction(async (tx) => {
        const { flow, policy } = await this.checked(tx, req, ['EXCHANGING']);
        if (flow.id !== snapshot.flow.id) throw new BadRequestException(unavailable);
        if (flow.purpose === 'TEST') {
          await this.testActor(tx, flow);
          await tx.socialLoginSettings.update({
            where: { id: 'wechat' },
            data: { testedAt: new Date() },
          });
          await tx.oAuthTransaction.update({ where: { id: flow.id }, data: { state: 'DONE' } });
          await this.audit(tx, flow.pendingUserId!, 'social.test-passed', flow.id);
          return { redirect: '/login/wechat' };
        }
        const identified = await tx.oAuthTransaction.update({
          where: { id: flow.id },
          data: {
            state: 'IDENTIFIED',
            subjectHash: this.subjectHash(flow.appId, subject.openid),
            encryptedSubject: encryptSecret(
              JSON.stringify(subject),
              this.key,
              `social-flow:${flow.id}`,
            ),
          },
        });
        if (flow.purpose === 'BIND') {
          // 主动关联仍需在确认页验证当前平台密码及按需邮箱，不在 GET 回调直接绑定。
          const session = flow.actorSessionId
            ? await tx.session.findUnique({ where: { id: flow.actorSessionId } })
            : null;
          if (
            !session ||
            session.revokedAt ||
            session.expiresAt <= new Date() ||
            session.userId !== flow.pendingUserId
          )
            throw new BadRequestException(unavailable);
          return { redirect: '/login/wechat/link' };
        }
        const linked = await tx.externalIdentity.findUnique({
          where: {
            provider_appId_subjectHash: {
              provider: 'wechat',
              appId: flow.appId,
              subjectHash: identified.subjectHash!,
            },
          },
        });
        if (!linked) return { redirect: '/login/wechat/link' };
        const user = await tx.user.findUniqueOrThrow({ where: { id: linked.userId } });
        if (user.status !== 'ACTIVE') throw new UnauthorizedException('账号不可用');
        const pending = await tx.oAuthTransaction.update({
          where: { id: flow.id },
          data: {
            externalIdentityId: linked.id,
            pendingUserId: user.id,
            credentialHash: tokenHash(user.passwordHash),
          },
        });
        if (policy.emailRequired) return { redirect: '/login/wechat' };
        return {
          redirect: '/dashboard',
          session: await this.complete(tx, req, pending, user, false, false),
        };
      });
    } catch {
      if (ownId)
        await this.infra.database.oAuthTransaction.updateMany({
          where: { id: ownId, state: { notIn: ['DONE', 'CANCELLED'] } },
          data: { state: 'FAILED', error: 'AUTH_FAILED', encryptedSubject: null },
        });
      return { redirect: '/login/wechat?error=authorization' };
    }
  }
  private mailHash(flow: OAuthTransaction, mode: string, email: string, credentialHash = '') {
    return keyedHash(this.key, 'social-mail', `${flow.id}:${mode}:${email}:${credentialHash}`);
  }
  private async passwordUser(identifier: string, value: string) {
    await this.security.limit('social-login-identifier', identifier, 15, 900);
    const user = await this.infra.database.user.findFirst({
      where: identifier.includes('@') ? { email: identifier } : { username: identifier },
    });
    this.dummyPassword ??= hashPassword(randomToken());
    const valid = await verifyPassword(user?.passwordHash ?? (await this.dummyPassword), value);
    if (!user || !valid || user.status !== 'ACTIVE')
      throw new UnauthorizedException('用户名、邮箱或密码错误，或账号已停用');
    return user;
  }
  private async issue(
    req: Request,
    flow: OAuthTransaction,
    mode: 'LOGIN' | 'LINK',
    user: User,
    email: string,
  ) {
    const credential = tokenHash(user.passwordHash);
    const occupied = await this.infra.database.user.findUnique({ where: { email } });
    if (occupied && occupied.id !== user.id) throw new ConflictException('邮箱已被使用');
    const challenge = await this.verification.issue(
      email,
      'WECHAT',
      flow.policyVersion,
      user.id,
      this.mailHash(flow, mode, email, credential),
    );
    try {
      await this.infra.database.$transaction(async (tx) => {
        const current = await this.checked(tx, req, ['IDENTIFIED', 'EMAIL']);
        const fresh = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
        if (
          !current.policy.emailRequired ||
          current.flow.id !== flow.id ||
          fresh.passwordHash !== user.passwordHash ||
          fresh.status !== 'ACTIVE' ||
          (fresh.email && fresh.email !== email)
        )
          throw new BadRequestException(unavailable);
        await tx.oAuthTransaction.update({
          where: { id: flow.id },
          data: {
            state: 'EMAIL',
            mode,
            pendingUserId: user.id,
            credentialHash: credential,
            email,
            verificationId: tokenHash(challenge.verificationToken),
          },
        });
      });
    } catch (error) {
      await this.infra.database.emailVerification.deleteMany({
        where: { id: tokenHash(challenge.verificationToken) },
      });
      throw error;
    }
    return { requiresEmailVerification: true as const, ...challenge };
  }
  async login(req: Request, input: unknown) {
    const data = parse(
      z.object({ password: password.optional(), email: emailSchema.optional() }).strict(),
      input,
    );
    await this.security.limit('social-login-ip', req.ip ?? '', 150, 900);
    const { flow, policy } = await this.infra.database.$transaction((tx) =>
      this.checked(tx, req, ['IDENTIFIED', 'EMAIL']),
    );
    if (!flow.externalIdentityId || !flow.pendingUserId || flow.purpose !== 'LOGIN')
      throw new BadRequestException(unavailable);
    const user = await this.infra.database.user.findUniqueOrThrow({
      where: { id: flow.pendingUserId },
    });
    if (user.status !== 'ACTIVE' || tokenHash(user.passwordHash) !== flow.credentialHash)
      throw new BadRequestException(unavailable);
    if (!policy.emailRequired)
      return this.infra.database.$transaction(async (tx) => {
        const current = await this.checked(tx, req, ['IDENTIFIED', 'EMAIL']);
        if (current.policy.emailRequired) throw new BadRequestException(unavailable);
        return this.complete(
          tx,
          req,
          current.flow,
          await tx.user.findUniqueOrThrow({ where: { id: user.id } }),
          false,
          false,
        );
      });
    if (
      !user.email &&
      (!data.password || !(await verifyPassword(user.passwordHash, data.password)))
    )
      throw new BadRequestException('补绑邮箱前请验证平台密码');
    const email = user.email ?? data.email;
    if (!email) throw new BadRequestException('请填写邮箱');
    return this.issue(req, flow, 'LOGIN', user, email);
  }
  async link(req: Request, input: unknown) {
    const data = parse(
      z
        .object({
          identifier: z.string().trim().toLowerCase().min(1).max(254),
          password,
          email: emailSchema.optional(),
        })
        .strict(),
      input,
    );
    await this.security.limit('social-link-ip', req.ip ?? '', 150, 900);
    const { flow, policy } = await this.infra.database.$transaction((tx) =>
      this.checked(tx, req, ['IDENTIFIED', 'EMAIL']),
    );
    if (flow.externalIdentityId || flow.purpose === 'TEST')
      throw new BadRequestException(unavailable);
    const user = await this.passwordUser(data.identifier, data.password);
    if (
      flow.purpose === 'BIND' &&
      (user.id !== flow.pendingUserId || tokenHash(user.passwordHash) !== flow.credentialHash)
    )
      throw new BadRequestException('请验证当前平台账号');
    if (policy.emailRequired) {
      const email = user.email ?? data.email;
      if (!email) throw new BadRequestException('平台已开启邮件验证，请填写绑定邮箱');
      return this.issue(req, flow, 'LINK', user, email);
    }
    return this.infra.database.$transaction(async (tx) => {
      const current = await this.checked(tx, req, ['IDENTIFIED', 'EMAIL']);
      if (current.policy.emailRequired || current.flow.id !== flow.id)
        throw new BadRequestException(unavailable);
      return this.complete(
        tx,
        req,
        { ...current.flow, credentialHash: tokenHash(user.passwordHash) },
        await tx.user.findUniqueOrThrow({ where: { id: user.id } }),
        false,
        true,
      );
    });
  }
  async registrationCode(req: Request, input: unknown) {
    const { email } = parse(z.object({ email: emailSchema }).strict(), input);
    await this.security.limit('social-register-mail-ip', req.ip ?? '', 30, 3600);
    const { flow, policy } = await this.infra.database.$transaction((tx) =>
      this.checked(tx, req, ['IDENTIFIED', 'EMAIL']),
    );
    if (flow.purpose !== 'LOGIN' || flow.externalIdentityId || !policy.emailRequired)
      throw new BadRequestException('当前不需要邮件注册验证');
    if (await this.infra.database.user.findUnique({ where: { email } }))
      throw new ConflictException('邮箱已被使用');
    const challenge = await this.verification.issue(
      email,
      'WECHAT',
      flow.policyVersion,
      undefined,
      this.mailHash(flow, 'REGISTER', email),
    );
    try {
      await this.infra.database.$transaction(async (tx) => {
        const current = await this.checked(tx, req, ['IDENTIFIED', 'EMAIL']);
        if (!current.policy.emailRequired || current.flow.id !== flow.id)
          throw new BadRequestException(unavailable);
        await tx.oAuthTransaction.update({
          where: { id: flow.id },
          data: {
            state: 'IDENTIFIED',
            mode: 'REGISTER',
            email,
            verificationId: tokenHash(challenge.verificationToken),
            pendingUserId: null,
            credentialHash: null,
          },
        });
      });
    } catch (error) {
      await this.infra.database.emailVerification.deleteMany({
        where: { id: tokenHash(challenge.verificationToken) },
      });
      throw error;
    }
    return challenge;
  }
  async register(req: Request, input: unknown) {
    const data = parse(
      z
        .object({
          username: usernameSchema,
          password: passwordSchema,
          email: emailSchema.optional(),
          verificationToken: token.optional(),
          code: code.optional(),
        })
        .strict(),
      input,
    );
    await this.security.limit('social-register-ip', req.ip ?? '', 20, 3600);
    const { flow, policy } = await this.infra.database.$transaction((tx) =>
      this.checked(tx, req, ['IDENTIFIED']),
    );
    if (flow.purpose !== 'LOGIN' || flow.externalIdentityId)
      throw new BadRequestException(unavailable);
    const mail =
      policy.emailRequired && data.verificationToken && data.code
        ? await this.verification.check(data.verificationToken, data.code, 'WECHAT')
        : null;
    if (
      policy.emailRequired &&
      (!mail ||
        mail.id !== flow.verificationId ||
        flow.mode !== 'REGISTER' ||
        mail.email !== data.email ||
        mail.credentialHash !== this.mailHash(flow, 'REGISTER', mail.email))
    )
      throw new BadRequestException('请完成本次微信注册的邮箱验证');
    const hashed = await hashPassword(data.password);
    return this.infra.database.$transaction(async (tx) => {
      const current = await this.checked(tx, req, ['IDENTIFIED']);
      if (
        current.policy.emailRequired !== policy.emailRequired ||
        current.flow.id !== flow.id ||
        current.flow.verificationId !== flow.verificationId
      )
        throw new BadRequestException(unavailable);
      if (mail) await this.verification.consume(tx, mail.id, current.policy.authPolicyVersion);
      const user = await this.identity.createUser(tx, data.username, hashed, mail?.email ?? null);
      return this.complete(
        tx,
        req,
        { ...current.flow, credentialHash: null },
        user,
        current.policy.emailRequired,
        true,
      );
    });
  }
  async verify(req: Request, input: unknown) {
    const data = parse(z.object({ verificationToken: token, code }).strict(), input);
    await this.security.limit('social-verify-ip', req.ip ?? '', 50, 900);
    const mail = await this.verification.check(data.verificationToken, data.code, 'WECHAT');
    return this.infra.database.$transaction(async (tx) => {
      const { flow, policy } = await this.checked(tx, req, ['EMAIL']);
      if (
        !policy.emailRequired ||
        flow.verificationId !== mail.id ||
        !flow.pendingUserId ||
        !flow.email ||
        !['LOGIN', 'LINK'].includes(flow.mode ?? '') ||
        mail.userId !== flow.pendingUserId ||
        mail.email !== flow.email ||
        mail.credentialHash !== this.mailHash(flow, flow.mode!, flow.email, flow.credentialHash!)
      )
        throw new BadRequestException(unavailable);
      const user = await tx.user.findUniqueOrThrow({ where: { id: flow.pendingUserId } });
      if (
        user.status !== 'ACTIVE' ||
        tokenHash(user.passwordHash) !== flow.credentialHash ||
        (user.email && user.email !== flow.email)
      )
        throw new BadRequestException(unavailable);
      await this.verification.consume(tx, mail.id, policy.authPolicyVersion);
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { email: flow.email, emailVerifiedAt: new Date() },
      });
      return this.complete(tx, req, flow, updated, true, flow.mode === 'LINK');
    });
  }
  async identityView(actor: Actor) {
    const [link, s] = await Promise.all([
      this.infra.database.externalIdentity.findUnique({
        where: { userId_provider: { userId: actor.user.id, provider: 'wechat' } },
      }),
      this.settings(),
    ]);
    return { linked: Boolean(link), available: s.enabled, createdAt: link?.createdAt ?? null };
  }
}
