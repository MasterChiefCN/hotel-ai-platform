import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import {
  hashPassword,
  randomToken,
  safeEqual,
  tokenHash,
  verifyPassword,
} from '../../../../../packages/security/src';
import { emailSchema, parse, passwordSchema, usernameSchema, userSelect } from '../validation';
import { SecurityService, type AuthRequest } from './security.service';
import { VerificationService } from './verification.service';

const credentialsSchema = z.object({ username: usernameSchema, password: passwordSchema });
const registrationSchema = credentialsSchema
  .extend({
    email: emailSchema.optional(),
    verificationToken: z.string().length(43).optional(),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict();
const proofSchema = z
  .object({ verificationToken: z.string().length(43), code: z.string().regex(/^\d{6}$/) })
  .strict();

@Injectable()
export class IdentityService {
  private dummyPassword?: Promise<string>;
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(VerificationService) private readonly verification: VerificationService,
  ) {}
  async options() {
    const [policy, smtp] = await Promise.all([
      this.infra.database.platformSettings.findUnique({ where: { id: 'default' } }),
      this.infra.database.smtpSettings.findUnique({
        where: { id: 'default' },
        select: { enabled: true },
      }),
    ]);
    return {
      setupRequired: !policy?.initializedAt,
      emailVerificationRequired: Boolean(smtp?.enabled),
    };
  }
  private async lockPolicy(tx: Prisma.TransactionClient, initialized = true) {
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
    const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (initialized && !policy.initializedAt) throw new BadRequestException('请先完成平台初始化');
    const smtp = await tx.smtpSettings.findUnique({ where: { id: 'default' } });
    return { ...policy, emailRequired: Boolean(smtp?.enabled) };
  }
  private async createUser(
    tx: Prisma.TransactionClient,
    username: string,
    passwordHash: string,
    email: string | null,
    administrator = false,
  ) {
    const user = await tx.user.create({
      data: {
        username,
        passwordHash,
        email,
        emailVerifiedAt: email ? new Date() : null,
        platformRole: administrator ? 'ADMIN' : 'USER',
      },
    });
    const workspace = await tx.workspace.create({
      data: {
        name: `${username} 的工作空间`,
        memberships: { create: { userId: user.id, role: 'OWNER' } },
        account: { create: {} },
      },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: workspace.id,
        actorId: user.id,
        action: administrator ? 'platform.initialize' : 'user.register',
        targetType: 'User',
        targetId: user.id,
        detail: {},
      },
    });
    return user;
  }
  private async createSession(
    tx: Prisma.TransactionClient,
    user: User,
    policyVersion: number,
    mfa: boolean,
    userAgent?: string,
  ) {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 7 * 86400000);
    await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: tokenHash(token),
        expiresAt,
        userAgent: userAgent?.slice(0, 300),
        authPolicyVersion: policyVersion,
        emailMfaVerified: mfa,
      },
    });
    // 最多保留 20 个有效设备会话。
    const excess = await tx.session.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 20,
      select: { id: true },
    });
    if (excess.length)
      await tx.session.updateMany({
        where: { id: { in: excess.map((s) => s.id) } },
        data: { revokedAt: new Date() },
      });
    return {
      token,
      expiresAt,
      user: await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: userSelect }),
    };
  }
  async setup(input: unknown, ip: string, userAgent?: string) {
    const data = parse(
      credentialsSchema.extend({ setupToken: z.string().length(64) }).strict(),
      input,
    );
    await this.security.limit('setup-ip', ip, 5, 900);
    if (!this.infra.env.SETUP_TOKEN)
      throw new ServiceUnavailableException('安装码未配置，请使用部署脚本生成的配置');
    if (!safeEqual(data.setupToken, this.infra.env.SETUP_TOKEN))
      throw new UnauthorizedException('安装码错误');
    const passwordHash = await hashPassword(data.password);
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx, false);
      if (policy.initializedAt) throw new ConflictException('平台已完成初始化');
      const user = await this.createUser(tx, data.username, passwordHash, null, true);
      await tx.platformSettings.update({
        where: { id: 'default' },
        data: { initializedAt: new Date() },
      });
      return this.createSession(tx, user, policy.authPolicyVersion, false, userAgent);
    });
  }
  async registrationCode(input: unknown, ip: string) {
    const { email } = parse(z.object({ email: emailSchema }).strict(), input);
    await this.security.limit('registration-code-ip', ip, 30, 3600);
    const options = await this.options();
    if (options.setupRequired || !options.emailVerificationRequired)
      throw new BadRequestException('当前不需要邮件注册验证');
    if (await this.infra.database.user.findUnique({ where: { email } }))
      throw new ConflictException('邮箱已被使用');
    const policy = await this.infra.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    return this.verification.issue(email, 'REGISTER', policy.authPolicyVersion);
  }
  async register(input: unknown, ip: string, userAgent?: string) {
    const data = parse(registrationSchema, input);
    await this.security.limit('register-ip', ip, 20, 3600);
    const options = await this.options();
    if (options.setupRequired) throw new BadRequestException('请先完成平台初始化');
    if (options.emailVerificationRequired && (!data.email || !data.verificationToken || !data.code))
      throw new BadRequestException('请填写邮箱并完成邮件验证码验证');
    const proof = options.emailVerificationRequired
      ? await this.verification.check(data.verificationToken!, data.code!, 'REGISTER')
      : null;
    if (proof && proof.email !== data.email) throw new BadRequestException('验证码与邮箱不匹配');
    const passwordHash = await hashPassword(data.password);
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      if (policy.emailRequired !== options.emailVerificationRequired)
        throw new ConflictException('注册方式已变化，请刷新后重试');
      if (policy.emailRequired)
        await this.verification.consume(tx, proof!.id, policy.authPolicyVersion);
      const user = await this.createUser(tx, data.username, passwordHash, proof?.email ?? null);
      return this.createSession(
        tx,
        user,
        policy.authPolicyVersion,
        policy.emailRequired,
        userAgent,
      );
    });
  }
  async login(input: unknown, ip: string, userAgent?: string) {
    const data = parse(
      z
        .object({
          identifier: z.string().trim().toLowerCase().min(1).max(254),
          password: z.string().min(1).max(128),
          email: emailSchema.optional(),
        })
        .strict(),
      input,
    );
    await this.security.limit('login-ip', ip, 150, 900);
    await this.security.limit('login-identifier', data.identifier, 15, 900);
    const user = await this.infra.database.user.findFirst({
      where: data.identifier.includes('@')
        ? { email: data.identifier }
        : { username: data.identifier },
    });
    if (user) await this.security.limit('login-account', user.id, 15, 900);
    this.dummyPassword ??= hashPassword(randomToken());
    const valid = await verifyPassword(
      user?.passwordHash ?? (await this.dummyPassword),
      data.password,
    );
    if (!user || !valid || user.status !== 'ACTIVE')
      throw new UnauthorizedException('用户名、邮箱或密码错误，或账号已停用');
    const policy = await this.infra.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    const options = await this.options();
    if (!policy.initializedAt) throw new BadRequestException('请先完成平台初始化');
    if (options.emailVerificationRequired) {
      const email = user.email ?? data.email;
      if (!email)
        return {
          requiresEmailVerification: true as const,
          requiresEmail: true,
          message: '平台已开启邮箱验证，请补绑邮箱后登录',
        };
      const existing = await this.infra.database.user.findUnique({ where: { email } });
      if (existing && existing.id !== user.id) throw new ConflictException('邮箱已被使用');
      const challenge = await this.verification.issue(
        email,
        'LOGIN',
        policy.authPolicyVersion,
        user.id,
        tokenHash(user.passwordHash),
      );
      return { requiresEmailVerification: true as const, requiresEmail: false, ...challenge };
    }
    return this.infra.database.$transaction(async (tx) => {
      const current = await this.lockPolicy(tx);
      const freshUser = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (
        current.emailRequired ||
        freshUser.status !== 'ACTIVE' ||
        freshUser.passwordHash !== user.passwordHash
      )
        throw new UnauthorizedException('登录方式或账号状态已变化，请重试');
      return this.createSession(tx, freshUser, current.authPolicyVersion, false, userAgent);
    });
  }
  async verifyLogin(input: unknown, ip: string, userAgent?: string) {
    const data = parse(proofSchema, input);
    await this.security.limit('login-verify-ip', ip, 50, 900);
    const proof = await this.verification.check(data.verificationToken, data.code, 'LOGIN');
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      if (!policy.emailRequired || !proof.userId)
        throw new BadRequestException('登录方式已变化，请重新登录');
      await this.verification.consume(tx, proof.id, policy.authPolicyVersion);
      const user = await tx.user.findUniqueOrThrow({ where: { id: proof.userId } });
      if (
        user.status !== 'ACTIVE' ||
        proof.credentialHash !== tokenHash(user.passwordHash) ||
        (user.email && user.email !== proof.email)
      )
        throw new UnauthorizedException('账号状态已变化，请重新登录');
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { email: proof.email, emailVerifiedAt: new Date() },
      });
      return this.createSession(tx, updated, policy.authPolicyVersion, true, userAgent);
    });
  }
  async bindCode(req: AuthRequest, input: unknown) {
    const { email, password } = parse(
      z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict(),
      input,
    );
    await this.security.limit('bind-user', req.identity.user.id, 10, 3600);
    if (!(await verifyPassword(req.identity.user.passwordHash, password)))
      throw new UnauthorizedException('当前密码错误');
    if (req.identity.user.email && req.identity.user.emailVerifiedAt)
      throw new BadRequestException('当前账号已绑定邮箱；更换邮箱将在后续版本提供');
    if (req.identity.user.email && req.identity.user.email !== email)
      throw new BadRequestException('请先验证当前账号已有的邮箱');
    const existing = await this.infra.database.user.findUnique({ where: { email } });
    if (existing && existing.id !== req.identity.user.id)
      throw new ConflictException('邮箱已被使用');
    return this.verification.issue(
      email,
      'BIND',
      req.identity.session.authPolicyVersion,
      req.identity.user.id,
      tokenHash(req.identity.user.passwordHash),
    );
  }
  async bind(req: AuthRequest, input: unknown) {
    const data = parse(proofSchema, input);
    const proof = await this.verification.check(data.verificationToken, data.code, 'BIND');
    if (proof.userId !== req.identity.user.id)
      throw new BadRequestException('验证码不属于当前账号');
    await this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      await this.verification.consume(tx, proof.id, policy.authPolicyVersion);
      const user = await tx.user.findUniqueOrThrow({ where: { id: proof.userId! } });
      if (user.status !== 'ACTIVE' || proof.credentialHash !== tokenHash(user.passwordHash))
        throw new UnauthorizedException('账号状态或密码已变化，请重新验证');
      if (user.email && (user.emailVerifiedAt || user.email !== proof.email))
        throw new ConflictException('账号已绑定其他邮箱');
      await tx.user.update({
        where: { id: user.id },
        data: { email: proof.email, emailVerifiedAt: new Date() },
      });
      await tx.session.updateMany({
        where: { userId: user.id, id: { not: req.identity.session.id }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.session.update({
        where: { id: req.identity.session.id },
        data: { emailMfaVerified: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'user.bind-email',
          targetType: 'User',
          targetId: user.id,
          detail: {},
        },
      });
    });
    return { message: '邮箱验证成功' };
  }
  async changePassword(req: AuthRequest, input: unknown) {
    const data = parse(
      z
        .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema })
        .strict(),
      input,
    );
    await this.security.limit('password-user', req.identity.user.id, 10, 900);
    if (!(await verifyPassword(req.identity.user.passwordHash, data.currentPassword)))
      throw new UnauthorizedException('当前密码错误');
    const passwordHash = await hashPassword(data.newPassword);
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      const updated = await tx.user.updateMany({
        where: {
          id: req.identity.user.id,
          status: 'ACTIVE',
          passwordHash: req.identity.user.passwordHash,
        },
        data: { passwordHash },
      });
      if (!updated.count) throw new ConflictException('账号状态已变化，请重新登录');
      await tx.session.updateMany({
        where: { userId: req.identity.user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.emailVerification.deleteMany({ where: { userId: req.identity.user.id } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: req.identity.user.id } });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'user.change-password',
          targetType: 'User',
          targetId: user.id,
          detail: {},
        },
      });
      return this.createSession(
        tx,
        user,
        policy.authPolicyVersion,
        policy.emailRequired,
        req.get('user-agent'),
      );
    });
  }
}
