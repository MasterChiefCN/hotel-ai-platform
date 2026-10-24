import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Prisma, StorageSettings } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { encryptSecret, verifyPassword } from '../../../../../packages/security/src';
import {
  cosConfiguration,
  cosCredentialsSchema,
  cosFieldsSchema,
} from '../../../../../packages/storage/src/settings';
import { CosObjectStore, type CosConfig } from '../../../../../packages/storage/src';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { parse } from '../validation';

type Identity = AuthRequest['identity'];
const proof = z
  .object({ revision: z.number().int().positive(), currentPassword: z.string().min(1).max(128) })
  .strict();
const saveSchema = proof
  .extend({
    enabled: z.boolean(),
    configuration: cosFieldsSchema.strict().optional(),
    credentials: cosCredentialsSchema.optional(),
  })
  .strict();

@Injectable()
export class CosConnectionProbe {
  async check(config: CosConfig, userId: string) {
    await new CosObjectStore(config).testConnection(userId);
  }
}

@Injectable()
export class StorageService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(CosConnectionProbe) private readonly probe: CosConnectionProbe,
  ) {}
  private async actor(tx: Prisma.TransactionClient, identity: Identity) {
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
    const session = await tx.session.findUnique({
      where: { id: identity.session.id },
      include: { user: true },
    });
    const policy = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (
      !session ||
      session.userId !== identity.user.id ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.authPolicyVersion !== policy.authPolicyVersion ||
      session.user.status !== 'ACTIVE' ||
      session.user.platformRole !== 'ADMIN' ||
      session.user.passwordHash !== identity.user.passwordHash
    )
      throw new ForbiddenException('管理员状态或会话已变化，请重新登录');
  }
  private async password(identity: Identity, password: string) {
    await this.security.limit('storage-change', identity.user.id, 20, 3600);
    if (!(await verifyPassword(identity.user.passwordHash, password)))
      throw new BadRequestException('当前管理员密码错误');
  }
  private async lock(tx: Prisma.TransactionClient, identity: Identity, revision: number) {
    await this.actor(tx, identity);
    await tx.$queryRaw`SELECT id FROM "StorageSettings" WHERE id = 'default' FOR UPDATE`;
    const settings = await tx.storageSettings.findUniqueOrThrow({ where: { id: 'default' } });
    if (settings.revision !== revision) throw new ConflictException('存储配置已变化，请刷新后重试');
    return settings;
  }
  private result(settings: StorageSettings) {
    // 不回显任何凭据。只在服务端解密时处理 SecretId/SecretKey/Token。
    let hasSecurityToken = false;
    if (settings.encryptedCredentials)
      hasSecurityToken = Boolean(
        cosConfiguration(settings, this.infra.env.CHANNEL_ENCRYPTION_KEY).securityToken,
      );
    return {
      enabled: settings.enabled,
      activeDriver: settings.enabled ? 'cos' : 'local',
      revision: settings.revision,
      bucket: settings.bucket,
      region: settings.region,
      endpoint: settings.endpoint,
      cdnDomain: settings.cdnDomain,
      prefix: settings.prefix,
      signedUrlTtlSeconds: settings.signedUrlTtlSeconds,
      hasCredentials: Boolean(settings.encryptedCredentials),
      hasSecurityToken,
      testedAt: settings.testedAt,
      referenceRetentionDays: settings.referenceRetentionDays,
    };
  }
  async view() {
    const value = this.result(
      await this.infra.database.storageSettings.findUniqueOrThrow({ where: { id: 'default' } }),
    );
    const [pending, failed] = await Promise.all([
      this.infra.database.referenceImage.count({ where: { state: 'DELETING' } }),
      this.infra.database.referenceImage.count({
        where: { state: { not: 'DELETED' }, cleanupError: { not: null } },
      }),
    ]);
    return { ...value, referenceCleanup: { pending, failed } };
  }
  async referencePolicy(identity: Identity, input: unknown) {
    const data = parse(
      proof.extend({
        referenceRetentionDays: z.number().int().min(1).max(30),
      }),
      input,
    );
    await this.password(identity, data.currentPassword);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, identity, data.revision);
      const next = await tx.storageSettings.update({
        where: { id: 'default' },
        data: {
          referenceRetentionDays: data.referenceRetentionDays,
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: identity.user.id,
          action: 'storage.reference-policy',
          targetType: 'StorageSettings',
          targetId: 'default',
          detail: {
            retentionDays: data.referenceRetentionDays,
          },
        },
      });
      return this.result(next);
    });
  }
  async save(identity: Identity, input: unknown) {
    const data = parse(saveSchema, input);
    await this.password(identity, data.currentPassword);
    return this.infra.database.$transaction(async (tx) => {
      const old = await this.lock(tx, identity, data.revision);
      if (old.enabled && (data.configuration || data.credentials))
        throw new BadRequestException('请先停用 COS，再修改配置并重新测试');
      const changed = Boolean(data.configuration || data.credentials);
      const fields = data.configuration ?? {
        bucket: old.bucket,
        region: old.region,
        endpoint: old.endpoint,
        cdnDomain: old.cdnDomain,
        prefix: old.prefix,
        signedUrlTtlSeconds: old.signedUrlTtlSeconds,
      };
      const encryptedCredentials = data.credentials
        ? encryptSecret(
            JSON.stringify(data.credentials),
            this.infra.env.CHANNEL_ENCRYPTION_KEY,
            'storage:cos:credentials:v1',
          )
        : old.encryptedCredentials;
      if (encryptedCredentials && !cosFieldsSchema.safeParse(fields).success)
        throw new BadRequestException('请填写完整的 COS 配置');
      const testedAt = changed ? null : old.testedAt;
      if (data.enabled && (!testedAt || !encryptedCredentials || !fields.bucket))
        throw new BadRequestException('请先保存 COS 配置并通过连接测试，再启用');
      const next = await tx.storageSettings.update({
        where: { id: 'default' },
        data: {
          ...fields,
          encryptedCredentials,
          testedAt,
          enabled: data.enabled,
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: identity.user.id,
          action: 'storage.update',
          targetType: 'StorageSettings',
          targetId: 'default',
          detail: {
            enabled: data.enabled,
            revision: next.revision,
            configurationChanged: changed,
            credentialChanged: Boolean(data.credentials),
          },
        },
      });
      return this.result(next);
    });
  }
  async test(identity: Identity, input: unknown) {
    const data = parse(proof, input);
    await this.password(identity, data.currentPassword);
    const settings = await this.infra.database.$transaction((tx) =>
      this.lock(tx, identity, data.revision),
    );
    if (settings.enabled) throw new BadRequestException('请先停用 COS 再测试连接');
    if (!settings.encryptedCredentials || !settings.bucket)
      throw new BadRequestException('请先保存 COS 配置');
    let passed = true;
    try {
      await this.probe.check(
        cosConfiguration(settings, this.infra.env.CHANNEL_ENCRYPTION_KEY),
        identity.user.id,
      );
    } catch {
      passed = false;
    }
    // 网络请求不占用事务；返回后复核会话/密码/策略和配置版本，过期结果不得用于启用。
    const result = await this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, identity, data.revision);
      const next = await tx.storageSettings.update({
        where: { id: 'default' },
        data: {
          testedAt: passed ? new Date() : null,
          enabled: passed ? settings.enabled : false,
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: identity.user.id,
          action: 'storage.test',
          targetType: 'StorageSettings',
          targetId: 'default',
          detail: { passed, revision: next.revision },
        },
      });
      return this.result(next);
    });
    if (!passed)
      throw new BadRequestException(
        'COS 测试失败，已保持本地存储。请刷新配置并检查私有桶、地域、凭据，以及 GetBucketACL/PutObject/GetObject/DeleteObject 权限；测试文件清理失败时请检查应用前缀。',
      );
    return { ...result, message: '私有桶检查、测试文件读写与删除均通过，可以启用 COS' };
  }
}
