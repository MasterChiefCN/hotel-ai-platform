import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import {
  hashPassword,
  randomToken,
  tokenHash,
  verifyPassword,
} from '../../../../../packages/security/src';
import { recordAuthActivity } from '../../../../../packages/security/src/auth-activity';
import { emailSchema, parse, passwordSchema, usernameSchema, userSelect } from '../validation';
import { SecurityService, type AuthRequest } from './security.service';
import { VerificationService } from './verification.service';
import { bindPromotion, readPromotionCode } from '../../../../../packages/promotion/src/referral';
import { issueRegistrationTrial } from '../../../../../packages/billing/src/registration-trials';
import { accountIdentifier, PhoneService, requireMainlandPhone } from './phone.service';
import {
  checkRegistrationEmail,
  registrationPolicy,
  registrationRules,
} from './registration-policy';

const credentialsSchema = z.object({ username: usernameSchema, password: passwordSchema });
const registrationSchema = credentialsSchema
  .extend({
    email: emailSchema.optional(),
    phone: z.string().max(20).optional(),
    method: z.enum(['PHONE', 'EMAIL']).optional(),
    phoneVerificationToken: z.string().length(43).optional(),
    phoneCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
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
    @Inject(PhoneService) private readonly phone: PhoneService,
  ) {}
  async options() {
    const [policy, smtp, social, trial, registration, sms] = await Promise.all([
      this.infra.database.platformSettings.findUnique({ where: { id: 'default' } }),
      this.infra.database.smtpSettings.findUnique({
        where: { id: 'default' },
        select: { enabled: true },
      }),
      this.infra.database.socialLoginSettings.findUnique({ where: { id: 'wechat' } }),
      this.infra.database.registrationTrialSettings.findUnique({
        where: { id: 'default' },
        select: { planId: true },
      }),
      registrationPolicy(this.infra.database),
      this.phone.settings(),
    ]);
    const smtpEnabled = Boolean(smtp?.enabled);
    const wechat = Boolean(
      policy?.initializedAt && social?.enabled && social.testedAt && social.encryptedSecret,
    );
    const methods = {
      PHONE: registrationRules(registration, 'PHONE', smtpEnabled),
      EMAIL: registrationRules(registration, 'EMAIL', smtpEnabled),
      WECHAT: registrationRules(registration, 'WECHAT', smtpEnabled),
    };
    for (const method of Object.values(methods))
      method.enabled &&= (!method.phone || Boolean(sms?.enabled)) && (!method.email || smtpEnabled);
    const loginMethods = {
      PHONE: policy?.phoneLoginEnabled ?? false,
      EMAIL: policy?.emailLoginEnabled ?? true,
    };
    methods.PHONE.enabled &&= loginMethods.PHONE;
    methods.EMAIL.enabled &&= loginMethods.EMAIL;
    methods.WECHAT.enabled &&= wechat;
    return {
      setupRequired: !policy?.initializedAt,
      emailVerificationRequired: Boolean(smtp?.enabled),
      passwordResetAvailable: Boolean(policy?.initializedAt && smtp),
      wechatLoginAvailable: wechat,
      registration: methods,
      loginMethods,
      registrationRevision: registration.revision,
      phoneBindingAvailable: Boolean(policy?.initializedAt && sms?.enabled),
      smsPasswordResetAvailable: Boolean(
        policy?.initializedAt && sms?.enabled && sms.recoveryEnabled,
      ),
      guestModeEnabled: Boolean(policy?.initializedAt && policy.guestModeEnabled),
      registrationTrialEnabled: Boolean(policy?.initializedAt && trial?.planId),
    };
  }
  async lockPolicy(tx: Prisma.TransactionClient, initialized = true) {
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
    const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (initialized && !policy.initializedAt) throw new BadRequestException('请先完成平台初始化');
    const smtp = await tx.smtpSettings.findUnique({ where: { id: 'default' } });
    return { ...policy, emailRequired: Boolean(smtp?.enabled) };
  }
  async createUser(
    tx: Prisma.TransactionClient,
    username: string,
    passwordHash: string,
    email: string | null,
    administrator = false,
    referral?: string,
    phone?: string,
  ) {
    const user = await tx.user.create({
      data: {
        username,
        passwordHash,
        email,
        emailVerifiedAt: email ? new Date() : null,
        phone,
        phoneVerifiedAt: phone ? new Date() : null,
        platformRole: administrator ? 'ADMIN' : 'USER',
      },
    });
    await tx.creditAccount.create({ data: { userId: user.id } });
    if (!administrator && referral)
      await bindPromotion(
        tx,
        user.id,
        readPromotionCode(referral, this.infra.env.CHANNEL_ENCRYPTION_KEY),
      );
    if (!administrator) await issueRegistrationTrial(tx, user.id);
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        action: administrator ? 'platform.initialize' : 'user.register',
        targetType: 'User',
        targetId: user.id,
        detail: {},
      },
    });
    return user;
  }
  async createSession(
    tx: Prisma.TransactionClient,
    user: User,
    policyVersion: number,
    mfa: boolean,
    userAgent?: string,
    externalIdentityId?: string,
    handoff?: { expiresAt: Date; sourceSessionId: string },
  ) {
    const token = randomToken();
    const expiresAt = handoff?.expiresAt ?? new Date(Date.now() + 7 * 86400000);
    await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: tokenHash(token),
        expiresAt,
        userAgent: userAgent?.slice(0, 300),
        authPolicyVersion: policyVersion,
        emailMfaVerified: mfa,
        authMethod: externalIdentityId ? 'WECHAT' : 'PASSWORD',
        externalIdentityId,
      },
    });
    // 最多保留 20 个有效设备会话。
    const excess = await tx.session.findMany({
      where: {
        userId: user.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(handoff && { id: { not: handoff.sourceSessionId } }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: handoff ? 19 : 20,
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
  async issueAdminHandoff(req: AuthRequest) {
    const { session } = req.identity;
    const code = randomToken();
    const now = new Date();
    const updated = await this.infra.database.session.updateMany({
      where: { id: session.id, revokedAt: null, expiresAt: { gt: now } },
      data: {
        adminHandoffHash: tokenHash(code),
        adminHandoffExpiresAt: new Date(Math.min(+session.expiresAt, +now + 60_000)),
      },
    });
    if (!updated.count) throw new UnauthorizedException('会话已失效，请重新登录');
    return {
      code,
      action: new URL('/api/v1/auth/admin-console/redeem', this.infra.env.ADMIN_ORIGIN).href,
    };
  }
  async redeemAdminHandoff(code: string, currentToken: string, userAgent?: string) {
    const expired = () =>
      new UnauthorizedException('跳转已失效，请返回用户控制台后重新进入管理后台');
    if (!/^[\w-]{43}$/.test(code)) throw expired();
    const hash = tokenHash(code);
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      const now = new Date();
      const source = await tx.session.findUnique({
        where: { adminHandoffHash: hash },
        include: { user: true },
      });
      if (!source || source.user.platformRole !== 'ADMIN' || source.user.status !== 'ACTIVE')
        throw expired();
      const consumed = await tx.session.updateMany({
        where: {
          id: source.id,
          adminHandoffHash: hash,
          adminHandoffExpiresAt: { gt: now },
          authPolicyVersion: policy.authPolicyVersion,
          expiresAt: { gt: now },
          revokedAt: null,
        },
        data: { adminHandoffHash: null, adminHandoffExpiresAt: null },
      });
      if (!consumed.count) throw expired();

      const current = /^[\w-]{43}$/.test(currentToken)
        ? await tx.session.findFirst({
            where: {
              tokenHash: tokenHash(currentToken),
              userId: source.userId,
              authPolicyVersion: policy.authPolicyVersion,
              expiresAt: { gt: now },
              revokedAt: null,
            },
          })
        : null;
      if (current) return null;
      return this.createSession(
        tx,
        source.user,
        policy.authPolicyVersion,
        source.emailMfaVerified,
        userAgent,
        source.externalIdentityId ?? undefined,
        { expiresAt: source.expiresAt, sourceSessionId: source.id },
      );
    });
  }
  async setup(input: unknown, ip: string, userAgent?: string) {
    const data = parse(credentialsSchema.strict(), input);
    await this.security.limit('setup-ip', ip, 5, 900);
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
    const { email, phone, method } = parse(
      z
        .object({
          email: emailSchema.optional(),
          phone: z.string().max(20).optional(),
          method: z.enum(['EMAIL', 'PHONE']).default('EMAIL'),
        })
        .strict()
        .refine((value) => Boolean(value.email) !== Boolean(value.phone)),
      input,
    );
    await this.security.limit('registration-code-ip', ip, 30, 3600);
    const options = await this.options();
    const policy = await this.infra.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    const registration = await registrationPolicy(this.infra.database);
    if (registration.revision !== options.registrationRevision)
      throw new ConflictException('注册方式已变化，请刷新后重试');
    const rules = registrationRules(registration, method, options.emailVerificationRequired);
    if (options.setupRequired || !options.registration[method].enabled)
      throw new BadRequestException('此注册方式未开放');
    if (phone) {
      if (!rules.phone) throw new BadRequestException('当前不需要手机验证');
      const contact = requireMainlandPhone(phone);
      if (await this.infra.database.user.findUnique({ where: { phone: contact } }))
        throw new ConflictException('手机号已被使用，请登录原账号');
      return this.phone.issue(
        contact,
        'REGISTER',
        method + ':' + registration.revision + ':' + policy.authPolicyVersion,
        ip,
      );
    }
    if (!email || !options.emailVerificationRequired)
      throw new BadRequestException('当前不需要邮件注册验证');
    checkRegistrationEmail(registration, email);
    if (await this.infra.database.user.findUnique({ where: { email } }))
      throw new ConflictException('邮箱已被使用');
    return this.verification.issue(email, 'REGISTER', policy.authPolicyVersion, {
      credentialHash: registration.revision
        ? tokenHash(method + ':' + registration.revision)
        : undefined,
    });
  }
  async register(input: unknown, ip: string, userAgent?: string, referral?: string) {
    const data = parse(registrationSchema, input);
    await this.security.limit('register-ip', ip, 20, 3600);
    const options = await this.options();
    const method = data.method ?? (data.phone ? 'PHONE' : 'EMAIL');
    const registration = await registrationPolicy(this.infra.database);
    if (registration.revision !== options.registrationRevision)
      throw new ConflictException('注册方式已变化，请刷新后重试');
    const rules = options.registration[method];
    if (options.setupRequired) throw new BadRequestException('请先完成平台初始化');
    if (!rules.enabled) throw new BadRequestException('此注册方式未开放');
    const needsEmail =
      rules.email ||
      Boolean(data.email && options.emailVerificationRequired && registration.revision);
    if (needsEmail && (!data.email || !data.verificationToken || !data.code))
      throw new BadRequestException('请填写邮箱并完成邮件验证码验证');
    if (rules.phone && (!data.phone || !data.phoneVerificationToken || !data.phoneCode))
      throw new BadRequestException('请完成手机号验证');
    const proof = needsEmail
      ? await this.verification.check(data.verificationToken!, data.code!, 'REGISTER')
      : null;
    if (proof) {
      checkRegistrationEmail(registration, proof.email);
      if (
        proof.email !== data.email ||
        (registration.revision &&
          proof.credentialHash !== tokenHash(method + ':' + registration.revision))
      )
        throw new BadRequestException('验证码与邮箱或注册方式不匹配');
    }
    const phoneProof = rules.phone
      ? await this.phone.check(data.phoneVerificationToken!, data.phoneCode!, 'REGISTER')
      : null;
    if (phoneProof && phoneProof.phone !== requireMainlandPhone(data.phone!))
      throw new BadRequestException('验证码与手机号不匹配');
    const passwordHash = await hashPassword(data.password);
    return this.infra.database.$transaction(async (tx) => {
      const policy = await this.lockPolicy(tx);
      const current = await registrationPolicy(tx);
      if (
        current.revision !== registration.revision ||
        policy.emailRequired !== options.emailVerificationRequired ||
        !(method === 'PHONE' ? policy.phoneLoginEnabled : policy.emailLoginEnabled)
      )
        throw new ConflictException('注册方式已变化，请刷新后重试');
      if (proof) await this.verification.consume(tx, proof.id, policy.authPolicyVersion);
      if (phoneProof) {
        const sms = await tx.smsSettings.findUnique({ where: { id: 'default' } });
        if (!sms?.enabled) throw new ConflictException('短信服务已停用');
        await this.phone.consume(
          tx,
          phoneProof.id,
          method + ':' + current.revision + ':' + policy.authPolicyVersion,
        );
        if (await tx.user.findUnique({ where: { phone: phoneProof.phone } }))
          throw new ConflictException('手机号已被使用，请登录原账号');
      }
      const user = await this.createUser(
        tx,
        data.username,
        passwordHash,
        proof?.email ?? null,
        false,
        referral,
        phoneProof?.phone,
      );
      return this.createSession(tx, user, policy.authPolicyVersion, Boolean(proof), userAgent);
    });
  }
  async login(input: unknown, ip: string, userAgent?: string) {
    const data = parse(
      z
        .object({
          identifier: z.string().trim().toLowerCase().min(1).max(254),
          password: z.string().min(1).max(128),
          method: z.enum(['PHONE', 'EMAIL', 'USERNAME']).optional(),
        })
        .strict(),
      input,
    );
    await this.security.limit('login-ip', ip, 150, 900);
    await this.security.limit('login-identifier', data.identifier, 15, 900);
    const where = accountIdentifier(data.identifier);
    const destination = (where.phone as string | undefined) ?? data.identifier;
    const purpose = where.phone ? 'PHONE_PASSWORD' : where.email ? 'EMAIL_PASSWORD' : 'PASSWORD';
    const user = await this.infra.database.user.findFirst({ where });
    if (user) await this.security.limit('login-account', user.id, 15, 900);
    this.dummyPassword ??= hashPassword(randomToken());
    const valid = await verifyPassword(
      user?.passwordHash ?? (await this.dummyPassword),
      data.password,
    );
    const result =
      user && valid && user.status === 'ACTIVE'
        ? await this.infra.database.$transaction(async (tx) => {
            const policy = await this.lockPolicy(tx);
            const method = where.phone ? 'PHONE' : where.email ? 'EMAIL' : 'USERNAME';
            if (
              ((method === 'PHONE' || data.method === 'PHONE') && !policy.phoneLoginEnabled) ||
              ((method === 'EMAIL' || data.method === 'EMAIL') && !policy.emailLoginEnabled) ||
              (data.method && method !== 'USERNAME' && method !== data.method)
            )
              return null;
            const freshUser = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
            if (
              freshUser.status !== 'ACTIVE' ||
              freshUser.passwordHash !== user.passwordHash ||
              (where.phone && (freshUser.phone !== user.phone || !freshUser.phoneVerifiedAt)) ||
              (where.email && freshUser.email !== user.email)
            )
              return null;
            return this.createSession(tx, freshUser, policy.authPolicyVersion, false, userAgent);
          })
        : null;
    if (!result) {
      await recordAuthActivity(
        this.infra.database,
        'LOGIN',
        purpose,
        destination,
        'FAILED',
        'INVALID_CREDENTIALS',
      );
      throw new UnauthorizedException('登录失败，请检查账号和密码后重试。');
    }
    await recordAuthActivity(this.infra.database, 'LOGIN', purpose, destination, 'SUCCEEDED');
    return result;
  }
  async bindCode(req: AuthRequest, input: unknown, admin = false) {
    if (admin && req.identity.user.platformRole !== 'ADMIN')
      throw new ForbiddenException('需要平台管理员权限');
    const { email, password } = parse(
      z
        .object({
          email: emailSchema,
          password: admin ? z.never().optional() : z.string().min(1).max(128),
        })
        .strict(),
      input,
    );
    if (!admin) {
      await this.security.limit('bind-user', req.identity.user.id, 10, 3600);
      if (!(await verifyPassword(req.identity.user.passwordHash, password!)))
        throw new UnauthorizedException('当前密码错误');
    }
    if (req.identity.user.emailVerifiedAt && (admin || req.identity.user.email === email))
      throw new BadRequestException('当前账号已绑定且验证此邮箱');
    if (
      req.identity.user.email &&
      !req.identity.user.emailVerifiedAt &&
      req.identity.user.email !== email
    )
      throw new BadRequestException('请先验证当前账号已有的邮箱');
    const existing = await this.infra.database.user.findUnique({ where: { email } });
    if (existing && existing.id !== req.identity.user.id)
      throw new ConflictException('邮箱已被使用');
    return this.verification.issue(email, 'BIND', req.identity.session.authPolicyVersion, {
      userId: req.identity.user.id,
      credentialHash: admin
        ? tokenHash(req.identity.user.passwordHash)
        : this.contactBinding(req.identity.user),
      adminBinding: admin,
    });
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
      const session = await tx.session.findUnique({ where: { id: req.identity.session.id } });
      const initialAdminProof =
        !user.emailVerifiedAt && proof.credentialHash === tokenHash(user.passwordHash);
      if (
        user.status !== 'ACTIVE' ||
        !session ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        (!initialAdminProof && proof.credentialHash !== this.contactBinding(user))
      )
        throw new UnauthorizedException('账号状态或密码已变化，请重新验证');
      if (user.email && !user.emailVerifiedAt && user.email !== proof.email)
        throw new ConflictException('账号已绑定其他邮箱');
      const owner = await tx.user.findUnique({ where: { email: proof.email } });
      if (owner && owner.id !== user.id) throw new ConflictException('邮箱已被使用');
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
  private contactBinding(user: User) {
    return tokenHash(JSON.stringify([user.id, user.passwordHash, user.email, user.phone]));
  }
  async phoneCode(req: AuthRequest, input: unknown) {
    const data = parse(
      z.object({ phone: z.string().max(20), password: z.string().min(1).max(128) }).strict(),
      input,
    );
    const phone = requireMainlandPhone(data.phone);
    const user = req.identity.user;
    await this.security.limit('bind-phone-user', user.id, 10, 3600);
    if (!(await verifyPassword(user.passwordHash, data.password)))
      throw new UnauthorizedException('当前密码错误');
    if (await this.infra.database.user.findUnique({ where: { phone } }))
      throw new ConflictException('手机号已绑定');
    return this.phone.issue(phone, 'BIND', this.contactBinding(user), req.ip ?? '');
  }
  async bindPhone(req: AuthRequest, input: unknown) {
    const data = parse(proofSchema, input);
    const proof = await this.phone.check(data.verificationToken, data.code, 'BIND');
    await this.infra.database.$transaction(async (tx) => {
      await this.lockPolicy(tx);
      const [user, session, sms] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: req.identity.user.id } }),
        tx.session.findUnique({ where: { id: req.identity.session.id } }),
        tx.smsSettings.findUnique({ where: { id: 'default' } }),
      ]);
      if (!sms?.enabled) throw new BadRequestException('手机绑定暂时不可用');
      if (
        !session ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        user.status !== 'ACTIVE'
      )
        throw new UnauthorizedException('账号状态已变化，请重新登录');
      await this.phone.consume(tx, proof.id, this.contactBinding(user));
      if (await tx.user.findUnique({ where: { phone: proof.phone } }))
        throw new ConflictException('手机号已绑定');
      await tx.user.update({
        where: { id: user.id },
        data: { phone: proof.phone, phoneVerifiedAt: new Date() },
      });
      await tx.session.updateMany({
        where: { userId: user.id, id: { not: session.id }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: user.phone ? 'user.change-phone' : 'user.bind-phone',
          targetType: 'User',
          targetId: user.id,
          detail: {},
        },
      });
    });
    return { message: '手机号验证成功' };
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
      return this.createSession(tx, user, policy.authPolicyVersion, false, req.get('user-agent'));
    });
  }
}
