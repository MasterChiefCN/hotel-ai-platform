import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Provider } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { decryptSecret, encryptSecret } from '../../../../../packages/security/src';
import { sessionExpired } from '../../../../../packages/security/src/session';
import {
  normalizeBaseUrl,
  OpenAiTransport,
  UpstreamError,
} from '../../../../../packages/providers/src/transport';
import {
  listModels,
  modelIdsSchema,
  testModel,
} from '../../../../../packages/providers/src/openai';
import { parse, uuidSchema } from '../validation';
import {
  creditRatesSchema,
  currentCreditRatesSchema,
} from '../../../../../packages/contracts/src/prices';
import { defaultImageSizes } from '../../../../../packages/contracts/src/images';
import { imageSizesSchema } from '../../../../../packages/contracts/src/image-schemas';
import { REFERENCE_MAX_FILES } from '../../../../../packages/contracts/src/references';

import { GenerationEngine } from '../../../../../packages/generation/src/engine';
import { visualReferenceMinimum } from '../../../../../packages/contracts/src/visual-factory';
import {
  visualConfigSchema,
  sceneSchema,
} from '../../../../../packages/visual-factory/src/templates';
import { globalModels } from '../../../../../packages/generation/src/settings';
import { generationLimitsSchema } from '../../../../../packages/contracts/src/generation-limits';
import { matchesModelProtocol } from '../../../../../packages/contracts/src/channels';
import { isVideoProtocol, videoProtocols } from '../../../../../packages/contracts/src/video-tools';
import { videoProfilesSchema } from '../../../../../packages/contracts/src/video-schemas';
import {
  availableVideoModels,
  videoModelRoute,
} from '../../../../../packages/generation/src/video-models';
type Actor = { userId: string; sessionId: string };
type Tx = Prisma.TransactionClient;
const version = z.number().int().positive();
const name = z.string().trim().min(1).max(100);
const apiKey = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/, '密钥不能包含空白或控制字符');
const providerSchema = z
  .object({
    name,
    baseUrl: z.string().min(1).max(500),
    apiKey,
    timeoutMs: z.number().int().min(1000).max(180000).default(60000),
    enabled: z.boolean().default(false),
  })
  .strict();
const capability = z.enum(['text', 'image-generation', 'video-generation']);
const protocol = z.enum([
  'unconfigured',
  'chat_completions',
  'images_generations',
  ...videoProtocols,
]);
const modelSchema = z
  .object({
    upstreamId: modelIdsSchema.element,
    protocol,
    capabilities: z.array(capability).max(1),
    imageInput: z.enum(['none', 'auto', 'base64', 'multipart']).default('none'),
    maxReferenceImages: z.number().int().min(1).max(REFERENCE_MAX_FILES).default(9),
    imageSizes: imageSizesSchema.default(defaultImageSizes),
    defaultImageSize: z.literal('auto').default('auto'),
    videoProfiles: videoProfilesSchema.default([]),
    enabled: z.boolean().default(false),
  })
  .strict()
  .refine(
    (v) =>
      (v.protocol === 'unconfigured' && v.capabilities.length === 0 && !v.enabled) ||
      (v.protocol === 'chat_completions' &&
        v.capabilities.length === 1 &&
        v.capabilities[0] === 'text') ||
      (v.protocol === 'images_generations' &&
        v.capabilities.length === 1 &&
        v.capabilities[0] === 'image-generation') ||
      (isVideoProtocol(v.protocol) && v.capabilities[0] === 'video-generation'),
    '协议与能力不匹配',
  )
  .refine(
    (v) =>
      v.imageInput === 'none' ||
      ((v.protocol === 'chat_completions' || v.protocol === 'images_generations') &&
        (v.imageInput !== 'multipart' || v.protocol === 'images_generations')),
    '图片输入方式与协议不匹配',
  )
  .refine(
    (v) => isVideoProtocol(v.protocol) === v.videoProfiles.length > 0,
    '视频模型至少需要一个视频规格',
  );
const channelView = (p: Provider & { _count?: { models: number } }) => ({
  id: p.id,
  name: p.name,
  baseUrl: p.baseUrl,
  enabled: p.enabled,
  timeoutMs: p.timeoutMs,
  configurationVersion: p.configurationVersion,
  encryptionKeyVersion: p.encryptionKeyVersion,
  hasApiKey: Boolean(p.encryptedApiKey),
  archivedAt: p.archivedAt,
  lastSyncedAt: p.lastSyncedAt,
  modelCount: p._count?.models ?? 0,
});

@Injectable()
export class ChannelsService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(OpenAiTransport) private readonly transport: OpenAiTransport,
  ) {}
  private generationEngine() {
    return new GenerationEngine(
      this.infra.database,
      this.infra.env,
      this.transport,
      this.infra.storage,
    );
  }
  async generationSettings() {
    const s = await this.infra.database.platformSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    return {
      revision: s.generationRevision,
      limits: generationLimitsSchema.parse(s.generationLimits),
      textModelId: s.textModelId,
      imageModelId: s.imageModelId,
      videoModelId: s.videoModelId,
      models: await this.generationEngine().models(),
      videoModels: await availableVideoModels(this.infra.database),
    };
  }
  async saveGenerationSettings(actor: Actor, input: unknown) {
    const q = parse(
      z
        .object({
          revision: z.number().int().min(0),
          textModelId: z.uuid().nullable(),
          imageModelId: z.uuid().nullable(),
          videoModelId: z.uuid().nullable().optional(),
          limits: generationLimitsSchema.optional(),
        })
        .strict(),
      input,
    );
    await this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const current = await tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
      if (current.generationRevision !== q.revision)
        throw new ConflictException('全局模型配置已更新，请刷新后重试');
      const models = await this.generationEngine().models(tx);
      for (const [id, kind] of [
        [q.textModelId, 'text'],
        [q.imageModelId, 'image-generation'],
      ] as const) {
        if (!id) continue;
        const model = models.find((m) => m.id === id && m.kind === kind);
        if (!model) throw new BadRequestException('请选择已启用且具有有效路由和价格的模型');
        if (model.maxReferenceImages < 1)
          throw new BadRequestException('全局模型需要支持图片输入，以覆盖看图分析和改图');
        if (kind === 'image-generation') {
          const templates = await tx.visualTemplate.findMany({
            where: { enabled: true, currentVersionId: { not: null } },
            include: { currentVersion: true },
          });
          for (const t of templates) {
            const minimum = visualReferenceMinimum(
              sceneSchema.parse(t.scene),
              visualConfigSchema.parse(t.currentVersion!.config),
            );
            if (model.maxReferenceImages < minimum)
              throw new BadRequestException('图片模型参考图上限不足以支持已启用的创作用途');
          }
        }
      }
      if (q.videoModelId && !(await videoModelRoute(tx, q.videoModelId))) {
        throw new BadRequestException('请选择已启用且具有可用渠道和视频规格的视频模型');
      }
      const previous = {
        ...(await globalModels(tx)),
        videoModelId: current.videoModelId,
        limits: current.generationLimits,
      };
      await tx.platformSettings.update({
        where: { id: 'default' },
        data: {
          textModelId: q.textModelId,
          imageModelId: q.imageModelId,
          videoModelId: q.videoModelId,
          generationLimits: q.limits,
          generationRevision: { increment: 1 },
        },
      });
      await this.audit(tx, actor, 'generation.settings-updated', 'PlatformSettings', 'default', {
        previous,
        textModelId: q.textModelId,
        imageModelId: q.imageModelId,
        videoModelId: q.videoModelId === undefined ? current.videoModelId : q.videoModelId,
        limits: q.limits ?? current.generationLimits,
      });
    });
    return this.generationSettings();
  }
  private async actor(tx: Tx, actor: Actor) {
    // 与平台角色、SMTP 策略变更使用同一锁；上游请求返回后再次确认操作者仍有效。
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR UPDATE`;
    const session = await tx.session.findUnique({
      where: { id: actor.sessionId },
      include: { user: true },
    });
    const settings = await tx.platformSettings.findUnique({ where: { id: 'default' } });
    if (
      !session ||
      session.userId !== actor.userId ||
      session.revokedAt ||
      sessionExpired(session) ||
      session.authPolicyVersion !== settings?.authPolicyVersion ||
      session.user.status !== 'ACTIVE' ||
      session.user.platformRole !== 'ADMIN'
    )
      throw new ForbiddenException('管理员状态或会话已变化，请重新登录');
    return session.user;
  }
  private async lock(tx: Tx, actor: Actor, id: string, expected?: number) {
    await this.actor(tx, actor);
    await tx.$queryRaw`SELECT id FROM "Provider" WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.provider.findUnique({ where: { id } });
    if (!p || p.archivedAt) throw new NotFoundException('渠道不存在或已归档');
    if (expected !== undefined && p.configurationVersion !== expected)
      throw new ConflictException('渠道已变化，请刷新后重试');
    return p;
  }
  private audit(
    tx: Tx,
    actor: Actor,
    action: string,
    targetType: string,
    targetId: string,
    detail: Prisma.InputJsonObject = {},
  ) {
    return tx.auditLog.create({
      data: { actorId: actor.userId, action, targetType, targetId, detail },
    });
  }
  private baseUrl(value: string) {
    try {
      return normalizeBaseUrl(value);
    } catch {
      throw new BadRequestException(
        '渠道地址须为公网 HTTPS 地址，不含账号、查询参数或片段；根地址自动补 /v1',
      );
    }
  }
  private config(p: Provider) {
    if (p.encryptionKeyVersion !== 1)
      throw new BadRequestException('不支持的渠道密钥版本，请重新设置密钥');
    return {
      baseUrl: p.baseUrl,
      timeoutMs: p.timeoutMs,
      apiKey: decryptSecret(
        p.encryptedApiKey,
        this.infra.env.CHANNEL_ENCRYPTION_KEY,
        `provider:${p.id}:api-key:v1`,
      ),
    };
  }
  list() {
    return this.infra.database.provider
      .findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { _count: { select: { models: true } } },
      })
      .then((items) => items.map(channelView));
  }
  async detail(id: string) {
    const p = await this.infra.database.provider.findUnique({
      where: { id },
      include: { models: { orderBy: { upstreamId: 'asc' } }, _count: { select: { models: true } } },
    });
    if (!p) throw new NotFoundException('渠道不存在');
    const ids = p.pendingModels === null ? null : modelIdsSchema.parse(p.pendingModels);
    const known = new Set(p.models.map((m) => m.upstreamId));
    const available = new Set(p.models.filter((m) => m.available).map((m) => m.upstreamId));
    const incoming = new Set(ids ?? []);
    return {
      ...channelView(p),
      models: p.models,
      syncPreview:
        ids && p.pendingSyncedAt
          ? {
              configurationVersion: p.configurationVersion,
              fetchedAt: p.pendingSyncedAt,
              models: ids,
              added: ids.filter((id) => !known.has(id)),
              missing: p.models
                .filter((m) => m.source === 'sync' && m.available && !incoming.has(m.upstreamId))
                .map((m) => m.upstreamId),
              restored: p.models
                .filter((m) => !m.available && incoming.has(m.upstreamId))
                .map((m) => m.upstreamId),
              unchanged: ids.filter((id) => available.has(id)).length,
            }
          : null,
    };
  }
  async create(actor: Actor, input: unknown) {
    const data = parse(providerSchema, input);
    const baseUrl = this.baseUrl(data.baseUrl);
    const id = randomUUID();
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const p = await tx.provider.create({
        data: {
          id,
          name: data.name,
          baseUrl,
          enabled: data.enabled,
          timeoutMs: data.timeoutMs,
          encryptedApiKey: encryptSecret(
            data.apiKey,
            this.infra.env.CHANNEL_ENCRYPTION_KEY,
            `provider:${id}:api-key:v1`,
          ),
        },
      });
      await this.audit(tx, actor, 'channel.create', 'Provider', id);
      return channelView(p);
    });
  }
  async update(actor: Actor, id: string, input: unknown) {
    const data = parse(
      z
        .object({
          configurationVersion: version,
          name: name.optional(),
          baseUrl: z.string().max(500).optional(),
          apiKey: apiKey.optional(),
          timeoutMs: z.number().int().min(1000).max(180000).optional(),
          enabled: z.boolean().optional(),
        })
        .strict(),
      input,
    );
    const baseUrl = data.baseUrl === undefined ? undefined : this.baseUrl(data.baseUrl);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, actor, id, data.configurationVersion);
      const p = await tx.provider.update({
        where: { id },
        data: {
          name: data.name,
          baseUrl,
          timeoutMs: data.timeoutMs,
          enabled: data.enabled,
          ...(data.apiKey
            ? {
                encryptedApiKey: encryptSecret(
                  data.apiKey,
                  this.infra.env.CHANNEL_ENCRYPTION_KEY,
                  `provider:${id}:api-key:v1`,
                ),
                encryptionKeyVersion: 1,
              }
            : {}),
          pendingModels: Prisma.DbNull,
          pendingSyncedAt: null,
          configurationVersion: { increment: 1 },
        },
      });
      await this.audit(tx, actor, 'channel.update', 'Provider', id, {
        keyRotated: Boolean(data.apiKey),
      });
      return channelView(p);
    });
  }
  async archive(actor: Actor, id: string, input: unknown) {
    const data = parse(z.object({ configurationVersion: version }).strict(), input);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, actor, id, data.configurationVersion);
      await tx.modelRoute.updateMany({
        where: { providerModel: { providerId: id } },
        data: { enabled: false },
      });
      await tx.providerModel.updateMany({ where: { providerId: id }, data: { enabled: false } });
      await tx.provider.update({
        where: { id },
        data: {
          enabled: false,
          archivedAt: new Date(),
          pendingModels: Prisma.DbNull,
          pendingSyncedAt: null,
          configurationVersion: { increment: 1 },
        },
      });
      await this.audit(tx, actor, 'channel.archive', 'Provider', id);
      return { message: '渠道已归档，历史模型和记录保留' };
    });
  }
  async sync(actor: Actor, id: string, input: unknown) {
    const { configurationVersion } = parse(
      z.object({ configurationVersion: version }).strict(),
      input,
    );
    const p = await this.infra.database.$transaction((tx) =>
      this.lock(tx, actor, id, configurationVersion),
    );
    let ids: string[];
    try {
      ids = await listModels(this.transport, this.config(p));
    } catch (error) {
      const code = error instanceof UpstreamError ? error.code : 'CONFIGURATION_ERROR';
      await this.audit(this.infra.database, actor, 'channel.sync-failed', 'Provider', id, { code });
      throw new BadRequestException(`模型拉取失败（${code}），原目录和待审核内容保持不变`);
    }
    await this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, actor, id, configurationVersion);
      await tx.provider.update({
        where: { id },
        data: {
          pendingModels: ids,
          pendingSyncedAt: new Date(),
          configurationVersion: { increment: 1 },
        },
      });
      await this.audit(tx, actor, 'channel.sync-preview', 'Provider', id, { count: ids.length });
    });
    return this.detail(id);
  }
  async applySync(actor: Actor, id: string, input: unknown) {
    const { configurationVersion, selectedIndexes } = parse(
      z
        .object({
          configurationVersion: version,
          // 与预览版本绑定的索引使 5000 个长标识的选择也保持在 64 KiB 内。
          selectedIndexes: z
            .array(z.number().int().min(0).max(4999))
            .min(1)
            .max(5000)
            .refine((items) => new Set(items).size === items.length, '不能重复选择模型'),
        })
        .strict(),
      input,
    );
    await this.infra.database.$transaction(
      async (tx) => {
        const p = await this.lock(tx, actor, id, configurationVersion);
        if (p.pendingModels === null || !p.pendingSyncedAt)
          throw new BadRequestException('没有可用的模型列表，请先拉取模型');
        const ids = modelIdsSchema.parse(p.pendingModels);
        const selected = selectedIndexes.map((index) => {
          const upstreamId = ids[index];
          if (upstreamId === undefined) throw new BadRequestException('所选模型不在本次拉取列表中');
          return upstreamId;
        });
        if (
          await tx.providerModel.count({ where: { providerId: id, upstreamId: { in: selected } } })
        )
          throw new ConflictException('所选模型已添加，请刷新列表后重试');
        await tx.providerModel.createMany({
          data: selected.map((upstreamId) => ({
            providerId: id,
            upstreamId,
            protocol: 'unconfigured',
            capabilities: [],
            source: 'sync',
            lastSeenAt: p.pendingSyncedAt,
          })),
        });
        await tx.provider.update({
          where: { id },
          data: {
            lastSyncedAt: p.pendingSyncedAt,
            configurationVersion: { increment: 1 },
          },
        });
        // 保留完整预览供继续选择和独立处理可用性差异，不用选择集判断上游缺失。
        await this.audit(tx, actor, 'channel.models-import', 'Provider', id, {
          count: selected.length,
        });
      },
      { timeout: 30000 },
    );
    return this.detail(id);
  }
  async applyAvailability(actor: Actor, id: string, input: unknown) {
    const { configurationVersion } = parse(
      z.object({ configurationVersion: version }).strict(),
      input,
    );
    await this.infra.database.$transaction(
      async (tx) => {
        const p = await this.lock(tx, actor, id, configurationVersion);
        if (p.pendingModels === null || !p.pendingSyncedAt)
          throw new BadRequestException('没有待确认的同步结果，请先拉取模型');
        const ids = modelIdsSchema.parse(p.pendingModels);
        if (ids.length) {
          await tx.providerModel.updateMany({
            where: { providerId: id, upstreamId: { in: ids } },
            data: { available: true, lastSeenAt: p.pendingSyncedAt },
          });
        }
        const missing = { providerId: id, source: 'sync', upstreamId: { notIn: ids } };
        await tx.modelRoute.updateMany({
          where: { providerModel: missing },
          data: { enabled: false },
        });
        await tx.providerModel.updateMany({
          where: missing,
          data: { available: false, enabled: false },
        });
        await tx.provider.update({
          where: { id },
          data: {
            lastSyncedAt: p.pendingSyncedAt,
            pendingModels: Prisma.DbNull,
            pendingSyncedAt: null,
            configurationVersion: { increment: 1 },
          },
        });
        await this.audit(tx, actor, 'channel.availability-apply', 'Provider', id, {
          listedCount: ids.length,
        });
      },
      { timeout: 30000 },
    );
    return this.detail(id);
  }
  async saveModel(actor: Actor, providerId: string, modelId: string | null, input: unknown) {
    const wrapper = parse(
      z.object({ configurationVersion: version, model: modelSchema }).strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, actor, providerId, wrapper.configurationVersion);
      const previous = modelId
        ? await tx.providerModel.findFirst({ where: { id: modelId, providerId } })
        : null;
      if (modelId && !previous) throw new NotFoundException('模型不存在');
      if (previous && previous.upstreamId !== wrapper.model.upstreamId)
        throw new BadRequestException('上游标识不可修改，请新建模型');
      if (previous && !previous.available && wrapper.model.enabled)
        throw new BadRequestException('上游已移除此模型，请重新同步确认可用');
      if (
        previous &&
        (previous.protocol !== wrapper.model.protocol ||
          JSON.stringify(previous.capabilities) !== JSON.stringify(wrapper.model.capabilities))
      ) {
        if (await tx.modelRoute.count({ where: { providerModelId: previous.id } }))
          throw new ConflictException('模型已绑定路由，请新建模型或先解除路由再修改能力');
      }
      const result = previous
        ? await tx.providerModel.update({ where: { id: previous.id }, data: wrapper.model })
        : await tx.providerModel.create({
            data: { ...wrapper.model, providerId, source: 'manual' },
          });
      await tx.provider.update({
        where: { id: providerId },
        data: {
          configurationVersion: { increment: 1 },
          pendingModels: Prisma.DbNull,
          pendingSyncedAt: null,
        },
      });
      await this.audit(
        tx,
        actor,
        previous ? 'channel.model-update' : 'channel.model-create',
        'ProviderModel',
        result.id,
        { providerId },
      );
      return result;
    });
  }
  async connectionTest(actor: Actor, id: string, input: unknown) {
    const data = parse(
      z
        .object({
          providerModelId: uuidSchema,
        })
        .strict(),
      input,
    );
    const { p, model, testId } = await this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const p = await this.lock(tx, actor, id);
      const model = await tx.providerModel.findFirst({
        where: { id: data.providerModelId, providerId: id, available: true },
      });
      if (!model || !['chat_completions', 'images_generations'].includes(model.protocol))
        throw new BadRequestException('请先为可用模型配置受支持的协议与能力');
      const audit = await this.audit(tx, actor, 'channel.test-started', 'Provider', id, {
        providerModelId: model.id,
        protocol: model.protocol,
        mayIncurCost: true,
      });
      return { p, model, testId: audit.id };
    });
    const start = Date.now();
    let code = 'OK';
    try {
      await testModel(this.transport, this.config(p), model.upstreamId, model.protocol);
    } catch (error) {
      code = error instanceof UpstreamError ? error.code : 'CONFIGURATION_ERROR';
    }
    const current = await this.infra.database.provider.findUnique({
      where: { id },
      select: { configurationVersion: true },
    });
    if (code === 'OK' && current?.configurationVersion !== p.configurationVersion)
      code = 'CONFIGURATION_CHANGED';
    const elapsedMs = Date.now() - start;
    await this.audit(this.infra.database, actor, 'channel.test-finished', 'Provider', id, {
      testId,
      code,
      elapsedMs,
      providerModelId: model.id,
      mayHaveIncurredCost: true,
    });
    return {
      success: code === 'OK',
      code,
      elapsedMs,
      mayHaveIncurredCost: true as const,
      message:
        code === 'OK'
          ? '上游响应验证通过；测试费用由渠道账户承担，平台不扣用户积分'
          : `连接测试未通过（${code}）；请求可能已产生上游费用，不会自动重试`,
    };
  }
  async platformModels() {
    const items = await this.infra.database.platformModel.findMany({
      orderBy: { slug: 'asc' },
      include: {
        routes: {
          orderBy: { priority: 'asc' },
          include: { providerModel: { include: { provider: true } } },
        },
      },
    });
    return items.map((m) => ({
      id: m.id,
      slug: m.slug,
      name: m.name,
      kind: m.kind,
      enabled: m.enabled,
      creditRates: m.creditRates === null ? null : creditRatesSchema.parse(m.creditRates),
      routes: m.routes.map((r) => ({
        id: r.id,
        providerModelId: r.providerModelId,
        priority: r.priority,
        enabled: r.enabled,
        providerName: r.providerModel.provider.name,
        upstreamId: r.providerModel.upstreamId,
        usable:
          r.enabled &&
          r.providerModel.enabled &&
          r.providerModel.available &&
          r.providerModel.provider.enabled &&
          !r.providerModel.provider.archivedAt,
      })),
    }));
  }
  async createPlatformModel(actor: Actor, input: unknown) {
    const data = parse(
      z
        .object({ slug: z.string().regex(/^[a-z][a-z0-9-]{1,99}$/), name, kind: capability })
        .strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const m = await tx.platformModel.create({ data });
      await this.audit(tx, actor, 'model.create', 'PlatformModel', m.id);
      return m;
    });
  }
  async updatePlatformModel(actor: Actor, id: string, input: unknown) {
    const data = parse(
      z.object({ name: name.optional(), enabled: z.boolean().optional() }).strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const m = await tx.platformModel.findUniqueOrThrow({ where: { id } });
      if (data.enabled) {
        const route = await tx.modelRoute.findFirst({
          where: {
            platformModelId: id,
            enabled: true,
            providerModel: {
              enabled: true,
              available: true,
              provider: { enabled: true, archivedAt: null },
            },
          },
        });
        if (!route || (m.kind !== 'video-generation' && m.creditRates === null))
          throw new BadRequestException(
            m.kind === 'video-generation'
              ? '启用前请配置可用视频渠道路由'
              : '启用前请配置可用渠道路由和积分价格',
          );
        if (
          m.kind !== 'video-generation' &&
          !currentCreditRatesSchema.safeParse(m.creditRates).success
        )
          throw new BadRequestException('请先保存按张计费的图片单价');
      }
      await tx.platformModel.update({ where: { id }, data });
      await this.audit(tx, actor, 'model.update', 'PlatformModel', m.id, {
        enabled: data.enabled ?? m.enabled,
      });
      return { message: '平台模型已更新' };
    });
  }
  async saveRoute(actor: Actor, id: string, input: unknown) {
    const data = parse(
      z
        .object({
          providerModelId: uuidSchema,
          priority: z.number().int().min(0).max(10000),
          enabled: z.boolean(),
        })
        .strict(),
      input,
    );
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const model = await tx.platformModel.findUniqueOrThrow({ where: { id } });
      const upstream = await tx.providerModel.findUnique({
        where: { id: data.providerModelId },
        include: { provider: true },
      });
      if (
        !upstream ||
        upstream.provider.archivedAt ||
        !matchesModelProtocol(model.kind, upstream.protocol) ||
        !Array.isArray(upstream.capabilities) ||
        !upstream.capabilities.includes(model.kind)
      )
        throw new BadRequestException('路由模型的协议、能力与平台模型不匹配');
      if (data.enabled && (!upstream.available || !upstream.enabled || !upstream.provider.enabled))
        throw new BadRequestException('请先启用可用的渠道及上游模型');
      const route = await tx.modelRoute.upsert({
        where: {
          platformModelId_providerModelId: {
            platformModelId: id,
            providerModelId: data.providerModelId,
          },
        },
        create: { ...data, platformModelId: id },
        update: { priority: data.priority, enabled: data.enabled },
      });
      await this.audit(tx, actor, 'model.route-save', 'ModelRoute', route.id, {
        platformModelId: id,
        enabled: data.enabled,
      });
      return route;
    });
  }
  async savePrice(actor: Actor, id: string, input: unknown) {
    const data = parse(z.object({ creditRates: currentCreditRatesSchema }).strict(), input);
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const model = await tx.platformModel.findUniqueOrThrow({ where: { id } });
      if (model.kind !== data.creditRates.kind)
        throw new BadRequestException('价格类型与模型能力不匹配');
      await tx.platformModel.update({ where: { id }, data });
      await this.audit(tx, actor, 'model.price-save', 'PlatformModel', id);
      return data;
    });
  }
  async removeRoute(actor: Actor, id: string, routeId: string) {
    return this.infra.database.$transaction(async (tx) => {
      await this.actor(tx, actor);
      const route = await tx.modelRoute.findFirst({ where: { id: routeId, platformModelId: id } });
      if (!route) throw new NotFoundException('路由不存在');
      await tx.modelRoute.delete({ where: { id: routeId } });
      await this.audit(tx, actor, 'model.route-remove', 'ModelRoute', routeId, {
        platformModelId: id,
      });
      return { message: '路由已移除，历史调用仍保留' };
    });
  }
}
