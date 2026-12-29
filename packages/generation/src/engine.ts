import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
import { creditsString } from '../../contracts/src/credits';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Environment } from '../../config/src';
import {
  Credits,
  expireCredits,
  lockAccount,
  requireActiveSubscription,
  spendableGrants,
} from '../../billing/src/credits';
import { BillingError } from '../../billing/src/calendar';
import { decryptSecret, encryptSecret } from '../../security/src';
import { sessionExpired } from '../../security/src/session';
import { OpenAiTransport, UpstreamError } from '../../providers/src/transport';
import { StorageManager } from '../../storage/src/manager';
import { creditAmountSchema } from '../../contracts/src/credit-schemas';
import { creditRatesSchema } from '../../contracts/src/prices';
import type {
  GenerationModel,
  GenerationView,
  GenerationPhase,
} from '../../contracts/src/generation';
import { chatChunkSchema, hasChatProgress } from '../../providers/src/chat';
import { textStreamTimeouts } from '../../providers/src/deadline';
import { maintainLease } from './lease';
import {
  generationInput,
  imageCharge,
  isFree,
  textCharge,
  type Input,
  type Usage,
} from './pricing';
import { ReferenceImages } from './references';
import { Materials, materialReferenceView } from '../../materials/src/service';
import type { ImageInput } from '../../contracts/src/references';
import {
  conversationSchema,
  ToolCallCollector,
  type AgentConversation,
  agentResponseSchema,
} from '../../providers/src/agent-protocol';

import { globalModels } from './settings';
import { generationPolicy, prepareConversation, checkChars } from './limits';
import {
  generationPolicySchema,
  legacyGenerationLimits,
  exceeds,
  type GenerationPolicy,
} from '../../contracts/src/generation-limits';
type Tx = Prisma.TransactionClient;
// Internal product extension: runs inside the same authorized account transaction.
// HTTP callers cannot supply hooks or override the locked route/price/settlement.
export interface GenerationExtension {
  kind: 'text' | 'image-generation';
  modelId?: string; // Trusted internal AgentRun snapshot only. Never accepted as an HTTP hook.
  imagePrice?: { creditsPerImage: string; templateVersionId: string; freePriceVersionId?: string };
  fingerprint: string;
  legacyFingerprint?: string;
  policy?: GenerationPolicy;
  conversation?: AgentConversation;
  validate(tx: Tx): Promise<void>;
  attach(tx: Tx, requestId: string): Promise<void>;
}
const include = {
  platformModel: true,
  reservation: true,
  job: { include: { assets: true } },
  attempts: { include: { usage: true }, orderBy: { sequence: 'asc' as const } },
  materials: {
    include: { material: { include: { files: true } } },
    orderBy: { position: 'asc' as const },
  },
} as const;
const routes = {
  enabled: true,
  providerModel: { enabled: true, available: true, provider: { enabled: true, archivedAt: null } },
} as const;
const createSchema = generationInput
  .extend({
    modelId: z.uuid().optional(),
    kind: z.enum(['text', 'image-generation']).optional(),
    idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
    materialIds: z
      .array(z.uuid())
      .max(REFERENCE_MAX_FILES)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
  })
  .strict();
function invalid(message: string, status = 400): never {
  throw new BillingError(status, message);
}

export class GenerationEngine {
  readonly credits: Credits;
  readonly references: ReferenceImages;
  readonly materials: Materials;
  constructor(
    readonly db: PrismaClient,
    readonly env: Environment,
    readonly transport: OpenAiTransport,
    readonly storage: StorageManager,
  ) {
    this.credits = new Credits(db);
    this.materials = new Materials(db, storage, (tx, userId, sessionId, admin) =>
      this.authorize(tx, userId, sessionId, admin),
    );
    this.references = new ReferenceImages(this.materials);
  }
  private encrypt(id: string, value: string, part: 'input' | 'result') {
    return encryptSecret(value, this.env.CHANNEL_ENCRYPTION_KEY, `generation:${id}:${part}:v1`);
  }
  private decrypt(id: string, value: string, part: 'input' | 'result') {
    return decryptSecret(value, this.env.CHANNEL_ENCRYPTION_KEY, `generation:${id}:${part}:v1`);
  }
  private referenceCapability(
    model: {
      imageInput: string;
      maxReferenceImages: number;
    },
    input: Pick<Input, 'referenceIds'>,
  ) {
    const count = input.referenceIds?.length ?? 0;
    if (count && (model.imageInput === 'none' || count > model.maxReferenceImages))
      invalid('当前服务暂不支持图片输入，或参考图数量超过上限');
  }
  private imageSize(
    model: { imageSizes: string[]; defaultImageSize: string },
    input: Pick<Input, 'size'>,
    kind: string,
  ) {
    if (kind !== 'image-generation') return input.size;
    if (input.size !== 'auto' && !model.imageSizes.includes(input.size))
      invalid('当前服务不支持所选图片比例，请重新选择');
    return input.size;
  }
  async authorize(tx: Tx, userId: string, sessionId: string, admin = false) {
    // 保持与身份/账务变更相同的政策锁 -> 账户锁顺序。
    await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR SHARE`;
    const [session, policy] = await Promise.all([
      tx.session.findUnique({ where: { id: sessionId }, include: { user: true } }),
      tx.platformSettings.findUniqueOrThrow({ where: { id: 'default' } }),
    ]);
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt ||
      sessionExpired(session) ||
      session.user.status !== 'ACTIVE' ||
      session.authPolicyVersion !== policy.authPolicyVersion ||
      (admin && session.user.platformRole !== 'ADMIN')
    )
      invalid('账号状态或会话已变化，请重新登录', 403);
  }
  async assertAgentRequestActive(tx: Tx, userId: string, requestId: string) {
    const step = await tx.agentStep.findUnique({
      where: { requestId },
      include: { run: { include: { task: true } } },
    });
    if (!step) return;
    const settings = await tx.agentSettings.findUnique({ where: { id: 'default' } });
    const version = settings?.currentVersionId
      ? await tx.agentConfigVersion.findUnique({ where: { id: settings.currentVersionId } })
      : null;
    const config = version?.config as { enabled?: boolean; tools?: string[] } | undefined;
    const memory = await tx.agentMemory.findUnique({ where: { userId } });
    if (
      step.run.stopRequested ||
      step.run.task.deletedAt ||
      !config?.enabled ||
      (step.name !== 'planner' && !config.tools?.includes(step.name))
    )
      invalid('助手任务已停止或工具已停用', 409);
    if (
      (memory?.profileRevision ?? 0) !== step.run.profileRevision ||
      (memory?.revision ?? 0) !== step.run.memoryRevision
    )
      invalid('酒店资料已变化，请补充新要求后继续', 409);
  }
  private async available(tx: Tx, userId: string, at: Date, creditEpoch: number) {
    const now = new Date();
    await expireCredits(tx, userId, now);
    const grants = await spendableGrants(tx, userId, creditEpoch, at, now);
    if (!grants.length) invalid('可用积分不足', 402);
  }
  private async model(tx: Tx | PrismaClient, id: string) {
    const model = await tx.platformModel.findFirst({
      where: { id, enabled: true },
      include: {
        routes: {
          where: routes,
          include: { providerModel: { include: { provider: true } } },
          orderBy: [{ priority: 'asc' }, { id: 'asc' }],
          take: 1,
        },
      },
    });
    if (!model || model.creditRates === null || !model.routes[0])
      invalid('创作服务暂不可用，请稍后重试', 409);
    const rates = creditRatesSchema.parse(model.creditRates);
    if (rates.kind === 'image-generation' && rates.schemaVersion !== 2)
      invalid('图片生成服务暂不可用，请稍后重试', 409);
    const upstream = model.routes[0].providerModel;
    if (
      rates.kind !== model.kind ||
      upstream.protocol !== (model.kind === 'text' ? 'chat_completions' : 'images_generations') ||
      !Array.isArray(upstream.capabilities) ||
      !upstream.capabilities.includes(model.kind)
    )
      invalid('创作服务配置异常，请联系管理员', 409);
    return { model, rates, route: model.routes[0] };
  }
  async models(db: Tx | PrismaClient = this.db): Promise<GenerationModel[]> {
    const models = await db.platformModel.findMany({
      where: { enabled: true, kind: { in: ['text', 'image-generation'] } },
      orderBy: { name: 'asc' },
    });
    const result: GenerationModel[] = [];
    for (const item of models) {
      try {
        const { model, rates } = await this.model(db, item.id);
        result.push({
          id: model.id,
          name: model.name,
          kind: rates.kind,
          rates,
          maxReferenceImages:
            model.routes[0]!.providerModel.imageInput === 'none'
              ? 0
              : model.routes[0]!.providerModel.maxReferenceImages,
          imageSizes:
            model.kind === 'image-generation' ? model.routes[0]!.providerModel.imageSizes : [],
          defaultImageSize: 'auto',
        });
      } catch (error) {
        if (!(error instanceof BillingError)) throw error;
      }
    }
    return result;
  }
  async capabilities(kind: 'text' | 'image-generation') {
    const configured = await globalModels(this.db);
    const id = kind === 'text' ? configured.textModelId : configured.imageModelId;
    const selected = (await this.models()).find((m) => m.id === id && m.kind === kind);
    if (!selected) return null;
    const { rates, maxReferenceImages, imageSizes, defaultImageSize } = selected;
    return { kind, rates, maxReferenceImages, imageSizes, defaultImageSize };
  }
  async create(
    userId: string,
    sessionId: string,
    body: unknown,
    admin = false,
    extension?: GenerationExtension,
  ) {
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) invalid('生成参数无效');
    const { idempotencyKey, materialIds, kind: requestedKind, ...rawInput } = parsed.data;
    const legacyKind = rawInput.modelId
      ? (
          await this.db.platformModel.findUnique({
            where: { id: rawInput.modelId },
            select: { kind: true },
          })
        )?.kind
      : null;
    const kind =
      extension?.kind ??
      requestedKind ??
      (legacyKind === 'image-generation' ? 'image-generation' : 'text');
    const input = { ...rawInput, modelId: rawInput.modelId ?? '' };
    const conversation = extension?.conversation
      ? conversationSchema.parse(extension.conversation)
      : undefined;
    if (materialIds && body && typeof body === 'object' && 'referenceIds' in body)
      invalid('不能同时提交两种素材标识');
    if (materialIds) input.referenceIds = materialIds;
    const previousPayloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          ...input,
          modelId: undefined,
          kind,
          admin,
          ...(extension ? { context: extension.fingerprint } : {}),
          ...(conversation ? { conversation } : {}),
        }),
      )
      .digest('hex');
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          ...input,
          modelId: undefined,
          maxOutputTokens: undefined,
          prompt: extension ? undefined : input.prompt,
          kind,
          admin,
          ...(extension ? { context: extension.fingerprint } : {}),
          ...(conversation ? { conversation } : {}),
        }),
      )
      .digest('hex');
    // Existing releases hashed the explicit model and original business form.
    // Accept only that exact old payload when recovering a committed request.
    const legacyPayloadHash = rawInput.modelId
      ? createHash('sha256')
          .update(
            JSON.stringify({
              ...input,
              admin,
              ...(extension
                ? { context: extension.legacyFingerprint ?? extension.fingerprint }
                : {}),
              ...(conversation ? { conversation } : {}),
            }),
          )
          .digest('hex')
      : null;
    const prior = await this.db.aiRequest.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
    });
    if (!prior) await this.materials.prepareReferences(userId, sessionId, input.referenceIds);
    const id = await this.db.$transaction(
      async (tx) => {
        await this.authorize(tx, userId, sessionId, admin);
        const creditEpoch = await lockAccount(tx, userId);
        const existing = await tx.aiRequest.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey } },
        });
        if (existing) {
          let legacyCompiledMatch = false;
          if (extension && existing.encryptedInput) {
            // The trusted business fingerprint binds all original form fields. A changed
            // snippet limit must not invalidate recovery of a previously compiled prompt.
            const stored = JSON.parse(
              this.decrypt(existing.id, existing.encryptedInput, 'input'),
            ) as Input;
            const previousInput = { ...input, prompt: stored.prompt };
            const hashes = [
              {
                ...previousInput,
                modelId: undefined,
                kind,
                admin,
                context: extension.fingerprint,
                ...(conversation ? { conversation } : {}),
              },
              {
                ...previousInput,
                admin,
                context: extension.legacyFingerprint ?? extension.fingerprint,
                ...(conversation ? { conversation } : {}),
              },
            ].map((value) => createHash('sha256').update(JSON.stringify(value)).digest('hex'));
            legacyCompiledMatch = hashes.includes(existing.payloadHash);
          }
          if (
            ![payloadHash, previousPayloadHash, legacyPayloadHash].includes(existing.payloadHash) &&
            !legacyCompiledMatch
          )
            invalid('同一幂等标识的参数不同', 409);
          return existing.id;
        }
        if (extension) await extension.validate(tx);
        const policy = extension?.policy
          ? generationPolicySchema.parse(extension.policy)
          : await generationPolicy(tx);
        const { limits } = policy;
        input.maxOutputTokens = limits.textMaxOutputTokens;
        const prepared = conversation ? prepareConversation(conversation, limits) : undefined;
        if (!conversation) {
          checkChars(
            input.prompt,
            kind === 'text' ? limits.textPromptChars : limits.imagePromptChars,
            '完整提示词',
          );
          if (!extension)
            checkChars(
              input.prompt,
              kind === 'text' ? limits.textInputChars : limits.imageDescriptionChars,
              '创作要求',
            );
          if (kind === 'text')
            prepareConversation(
              { messages: [{ role: 'user', content: input.prompt }], tools: [] },
              limits,
            );
        }
        const now = new Date();
        await requireActiveSubscription(tx, userId, now);
        const active = await tx.aiRequest.count({
          where: { userId, status: { in: ['PENDING', 'RUNNING'] } },
        });
        if (active >= 3) invalid('最多同时处理三个生成请求', 429);
        if (
          (await tx.aiRequest.count({
            where: { userId, createdAt: { gt: new Date(now.getTime() - 3600000) } },
          })) >= 60
        )
          invalid('每小时最多创建六十次生成请求，请稍后继续', 429);
        const configured = await globalModels(tx);
        const modelId =
          extension?.modelId ??
          (kind === 'text' ? configured.textModelId : configured.imageModelId);
        if (!modelId)
          invalid(
            kind === 'text' ? '文本服务暂不可用，请稍后重试' : '图片生成服务暂不可用，请稍后重试',
            409,
          );
        input.modelId = modelId;
        const { model, route, rates: modelRates } = await this.model(tx, modelId);
        const rates =
          extension?.imagePrice && model.kind === 'image-generation'
            ? {
                schemaVersion: 2 as const,
                kind: 'image-generation' as const,
                creditsPerImage: creditAmountSchema.parse(extension.imagePrice.creditsPerImage),
              }
            : modelRates;
        if (!isFree(rates, input)) await this.available(tx, userId, now, creditEpoch);
        if (extension && model.kind !== extension.kind) invalid('创作服务与当前用途不匹配');
        this.referenceCapability(route.providerModel, input);
        await this.references.check(tx, userId, input.referenceIds);
        const size = this.imageSize(route.providerModel, input, model.kind);
        const requestId = randomUUID();
        await tx.aiRequest.create({
          data: {
            id: requestId,
            userId,
            creditEpoch,
            platformModelId: model.id,
            creditRates: rates,
            idempotencyKey,
            payloadHash,
            purpose: admin ? 'admin-test' : 'user',
            encryptedInput: this.encrypt(
              requestId,
              JSON.stringify({
                ...input,
                sessionId,
                generationPolicy: policy,
                ...(prepared ? { agentConversation: prepared } : {}),
              }),
              'input',
            ),
          },
        });
        await this.references.bind(tx, userId, requestId, input.referenceIds);
        await tx.aiAttempt.create({
          data: {
            userId,
            requestId,
            providerModelId: route.providerModelId,
            sequence: 1,
            routeSnapshot: {
              routeId: route.id,
              providerId: route.providerModel.providerId,
              providerName: route.providerModel.provider.name,
              upstreamId: route.providerModel.upstreamId,
              protocol: route.providerModel.protocol,
              configurationVersion: route.providerModel.provider.configurationVersion,
              ...(extension?.imagePrice
                ? {
                    priceSource: extension.imagePrice.freePriceVersionId
                      ? 'visual-free'
                      : 'visual-template',
                    templateVersionId: extension.imagePrice.templateVersionId,
                    ...(extension.imagePrice.freePriceVersionId
                      ? { freePriceVersionId: extension.imagePrice.freePriceVersionId }
                      : {}),
                  }
                : {}),
              providerCost: null,
              imageInput: route.providerModel.imageInput,
              maxReferenceImages: route.providerModel.maxReferenceImages,
              imageSizes: route.providerModel.imageSizes,
              size,
            },
          },
        });
        if (model.kind === 'image-generation') {
          await this.materials.reserveGeneration(tx, userId, requestId);
          await tx.generationJob.create({
            data: {
              userId,
              requestId,
              queueJobId: requestId,
              parameters: { size, quality: input.quality, count: 1 },
            },
          });
          await tx.outboxEvent.create({
            data: {
              topic: 'generation.image',
              dedupeKey: `generation:${requestId}`,
              payload: { requestId },
            },
          });
        }
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'generation.created',
            targetType: 'AiRequest',
            targetId: requestId,
            detail: {
              purpose: admin ? 'admin-test' : 'user',
              modelId: model.id,
              billingMode: 'POSTPAID',
            },
          },
        });
        if (extension) await extension.attach(tx, requestId);
        return requestId;
      },
      { timeout: 10000 },
    );
    return this.view(id, userId);
  }
  async view(id: string, userId: string): Promise<GenerationView> {
    const r = await this.db.aiRequest.findFirst({ where: { id, userId }, include });
    if (!r) invalid('请求不存在', 404);
    const usage = r.attempts[0]?.usage;
    let text = r.encryptedResult ? this.decrypt(r.id, r.encryptedResult, 'result') : null;
    // Private tool-turn reasoning is retained encrypted for the next upstream turn only.
    if (text?.startsWith('{')) {
      try {
        const result = agentResponseSchema.safeParse(JSON.parse(text));
        if (
          result.success &&
          (result.data.reasoningContent !== undefined || result.data.reasoning !== undefined)
        )
          text = JSON.stringify({ content: result.data.content, toolCalls: result.data.toolCalls });
      } catch {
        /* Ordinary text is not necessarily JSON. */
      }
    }
    const outputs = await this.db.material.findMany({
      where: { requestId: id, userId, source: 'AIGC' },
      include: { files: true },
    });
    return {
      id: r.id,
      modelName:
        r.platformModel.kind === 'text'
          ? '文本创作'
          : r.platformModel.kind === 'video-generation'
            ? '视频创作'
            : '图片创作',
      kind: r.platformModel.kind,
      status: r.status,
      errorCode: r.errorCode,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      reserved:
        r.reservation?.billingMode === 'RESERVED' ? creditsString(r.reservation.amount) : '0.00',
      charged: creditsString((r.reservation?.settled ?? 0n) - r.failureRefundedCredits),
      text,
      assets: outputs.map((m) => {
        const f = m.files.find((f) => f.role === 'ORIGINAL')!;
        return {
          id: m.id,
          contentType: f.contentType,
          sizeBytes: f.sizeBytes.toString(),
          available: m.state === 'READY',
        };
      }),
      references: r.materials.map((link) => materialReferenceView(link.material)),
      usage: usage
        ? {
            inputTokens: usage.inputTokens?.toString() ?? null,
            cachedInputTokens: usage.cachedInputTokens?.toString() ?? null,
            outputTokens: usage.outputTokens?.toString() ?? null,
            imageCount: usage.imageCount,
            costAmount: usage.costAmount?.toString() ?? null,
            costCurrency: usage.costCurrency,
          }
        : null,
    };
  }
  async agentResult(id: string, userId: string) {
    const request = await this.db.aiRequest.findFirst({
      where: { id, userId, status: 'SUCCEEDED' },
    });
    if (
      !request?.encryptedResult ||
      !request.encryptedInput ||
      !JSON.parse(this.decrypt(id, request.encryptedInput, 'input')).agentConversation
    )
      invalid('规划结果不存在', 404);
    return agentResponseSchema.parse(
      JSON.parse(this.decrypt(id, request.encryptedResult, 'result')),
    );
  }
  async retryFailed(
    userId: string,
    sessionId: string,
    sourceId: string,
    idempotencyKey: string,
    extension: GenerationExtension,
  ) {
    const source = await this.db.aiRequest.findFirst({
      where: { id: sourceId, userId, status: 'FAILED' },
      include: { attempts: { take: 1 } },
    });
    if (!source?.encryptedInput) invalid('只有已失败的请求可以重试', 409);
    const input = JSON.parse(this.decrypt(sourceId, source.encryptedInput, 'input')) as Input;
    const snapshot = source.attempts[0]?.routeSnapshot as Record<string, Prisma.JsonValue> | null;
    const lockedRates =
      snapshot && ['visual-template', 'visual-free'].includes(String(snapshot.priceSource))
        ? creditRatesSchema.parse(source.creditRates)
        : null;
    const imagePrice =
      lockedRates?.kind === 'image-generation' &&
      lockedRates.schemaVersion === 2 &&
      typeof snapshot?.templateVersionId === 'string'
        ? {
            creditsPerImage: lockedRates.creditsPerImage,
            templateVersionId: snapshot.templateVersionId,
            ...(typeof snapshot.freePriceVersionId === 'string'
              ? { freePriceVersionId: snapshot.freePriceVersionId }
              : {}),
          }
        : undefined;
    return this.create(
      userId,
      sessionId,
      {
        modelId: input.modelId,
        prompt: input.prompt,
        materialIds: input.referenceIds ?? [],
        maxOutputTokens: input.maxOutputTokens,
        size: input.size,
        quality: input.quality,
        idempotencyKey,
      },
      false,
      {
        ...extension,
        imagePrice: extension.imagePrice ?? imagePrice,
        fingerprint: extension.fingerprint + ':retry:' + sourceId,
      },
    );
  }
  async history(userId: string, page: number) {
    const where = { userId };
    const [items, total] = await Promise.all([
      this.db.aiRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 10,
        take: 10,
        select: { id: true },
      }),
      this.db.aiRequest.count({ where }),
    ]);
    return { items: await Promise.all(items.map((r) => this.view(r.id, userId))), page, total };
  }
  async asset(id: string, userId: string) {
    return this.materials.download(userId, id);
  }
  async execute(
    id: string,
    delta: (text: string) => void = () => {},
    progress: (phase: GenerationPhase) => void = () => {},
    onReasoning: (text: string) => void = () => {},
  ) {
    const original = await this.db.aiRequest.findUnique({
      where: { id },
      include: { attempts: { take: 1 } },
    });
    if (
      !original?.encryptedInput ||
      !original.attempts[0] ||
      original.status !== 'PENDING' ||
      original.purpose === 'visual-video'
    )
      return;
    const input = JSON.parse(this.decrypt(id, original.encryptedInput, 'input')) as Input & {
      sessionId: string;
      agentConversation?: AgentConversation;
      generationPolicy?: GenerationPolicy;
    };
    const policy = input.generationPolicy
      ? generationPolicySchema.parse(input.generationPolicy)
      : { revision: 0, limits: legacyGenerationLimits };
    const attempt = original.attempts[0];
    let text = '',
      sent = false,
      usage: Usage | undefined,
      imageCount: number | undefined,
      upstreamId: string | undefined;
    const started = Date.now();
    let completedResult: Parameters<GenerationEngine['finish']>[1] | undefined;
    let claimed = false;
    const controller = new AbortController();
    let releaseLease: (() => Promise<void>) | undefined;
    try {
      claimed = await this.db.$transaction(async (tx) => {
        // 先取得政策锁，再锁账户；失效会话会在 claim 后由 finish 释放预算。
        await tx.$queryRaw`SELECT id FROM "PlatformSettings" WHERE id = 'default' FOR SHARE`;
        await lockAccount(tx, original.userId);
        const changed = await tx.aiRequest.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'RUNNING', leaseExpiresAt: new Date(Date.now() + 600000) },
        });
        if (!changed.count) return false;
        await tx.aiAttempt.update({ where: { id: attempt.id }, data: { status: 'RUNNING' } });
        await tx.generationJob.updateMany({
          where: { requestId: id },
          data: { status: 'RUNNING' },
        });
        return true;
      });
      if (!claimed) return;
      const rates = creditRatesSchema.parse(original.creditRates);
      releaseLease = maintainLease(async () => {
        const now = new Date();
        const renewed = await this.db.aiRequest.updateMany({
          where: { id, status: 'RUNNING', leaseExpiresAt: { gt: now } },
          data: { leaseExpiresAt: new Date(now.getTime() + 600000) },
        });
        if (!renewed.count) controller.abort();
      });
      const selected = await this.db.$transaction(async (tx) => {
        await this.authorize(
          tx,
          original.userId,
          input.sessionId,
          original.purpose === 'admin-test',
        );
        await lockAccount(tx, original.userId);
        await this.assertAgentRequestActive(tx, original.userId, id);
        const reservation = await tx.creditReservation.findUnique({
          where: { requestId: id },
          include: { allocations: { include: { grant: true } } },
        });
        const now = new Date();
        await requireActiveSubscription(tx, original.userId, now);
        if (
          reservation &&
          (reservation.status !== 'HELD' ||
            reservation.allocations.some(
              ({ grant }) =>
                grant.validFrom > now || (grant.expiresAt !== null && grant.expiresAt <= now),
            ))
        )
          invalid('排队期间原冻结积分已到期，请重新提交', 402);
        if (!reservation && !isFree(rates, input))
          await this.available(tx, original.userId, original.createdAt, original.creditEpoch);
        if (rates.kind === 'image-generation') {
          const hold = await tx.storageReservation.findUnique({ where: { requestId: id } });
          if (!hold) await this.materials.reserveGeneration(tx, original.userId, id);
          else if (hold.state !== 'HELD') invalid('结果存储预留已失效', 409);
        }
        const route = await tx.modelRoute.findFirst({
          where: {
            ...routes,
            platformModelId: original.platformModelId,
            providerModelId: attempt.providerModelId,
            platformModel: { enabled: true },
          },
          include: { providerModel: { include: { provider: true } } },
        });
        if (!route) invalid('创作服务已停用', 409);
        const snapshot = attempt.routeSnapshot as Record<string, Prisma.JsonValue> | null;
        if (snapshot?.configurationVersion !== route.providerModel.provider.configurationVersion)
          invalid('渠道配置已变化，请重新提交', 409);
        if (
          snapshot?.imageInput !== undefined &&
          (snapshot.imageInput !== route.providerModel.imageInput ||
            Number(snapshot.maxReferenceImages) > route.providerModel.maxReferenceImages)
        )
          invalid('图片输入配置已变化，请重新提交', 409);
        return route;
      });
      const p = selected.providerModel.provider;
      const config = {
        baseUrl: p.baseUrl,
        timeoutMs: p.timeoutMs,
        apiKey: decryptSecret(
          p.encryptedApiKey,
          this.env.CHANNEL_ENCRYPTION_KEY,
          `provider:${p.id}:api-key:v1`,
        ),
      };
      const snapshot = attempt.routeSnapshot as Record<string, Prisma.JsonValue>;
      // 新任务锁定最终像素值；旧任务继续使用原参数和旧价格。
      const size = typeof snapshot.size === 'string' ? snapshot.size : input.size;
      if (
        rates.kind === 'image-generation' &&
        rates.schemaVersion === 2 &&
        size !== 'auto' &&
        !selected.providerModel.imageSizes.includes(size)
      )
        invalid('图片比例配置已变化，请重新提交', 409);
      this.referenceCapability(selected.providerModel, input);
      const referenceInputs = await this.references.inputs(
        id,
        original.userId,
        selected.providerModel.imageInput as ImageInput,
      );
      if (rates.kind === 'text') {
        if (!this.transport.stream) throw new UpstreamError('STREAM_UNAVAILABLE');
        let done = false,
          finished = false;
        let finishReason = '';
        let phase: GenerationPhase = 'waiting';
        let reasoningContent: string | undefined, reasoning: string | undefined;
        progress(phase);
        const collector = new ToolCallCollector(policy.limits.toolArgumentChars);
        const conversation = input.agentConversation
          ? conversationSchema.parse(input.agentConversation)
          : null;
        const messages: object[] = conversation
          ? conversation.messages.map((m) => ({ ...m }))
          : [{ role: 'user', content: input.prompt }];
        if (referenceInputs.length) {
          let lastUser = messages.length - 1;
          while (
            lastUser >= 0 &&
            (!('role' in messages[lastUser]!) ||
              (messages[lastUser] as { role: string }).role !== 'user')
          )
            lastUser--;
          if (lastUser < 0) throw new UpstreamError('INVALID_AGENT_CONTEXT');
          const message = messages[lastUser] as { role: string; content: string };
          messages[lastUser] = {
            ...message,
            content: [
              { type: 'text', text: message.content },
              ...referenceInputs.map((ref) => ({ type: 'image_url', image_url: { url: ref.url } })),
            ],
          };
        }
        sent = true;
        await this.transport.stream(
          {
            ...config,
            signal: controller.signal,
            streamTimeouts: textStreamTimeouts(p.timeoutMs),
            endpoint: 'chat/completions',
            responseLimitBytes: null,
            body: {
              model: selected.providerModel.upstreamId,
              messages,
              ...(conversation?.tools.length
                ? { tools: conversation.tools, tool_choice: 'auto', parallel_tool_calls: false }
                : {}),
              ...(input.maxOutputTokens === null ? {} : { max_tokens: input.maxOutputTokens }),
              stream: true,
              stream_options: { include_usage: true },
              store: false,
            },
          },
          (data) => {
            if (done) throw new UpstreamError('INVALID_RESPONSE');
            if (data === '[DONE]') {
              done = true;
              return;
            }
            const chunk = chatChunkSchema.parse(JSON.parse(data) as unknown);
            if (chunk.id) upstreamId = chunk.id;
            for (const choice of chunk.choices) {
              if ((choice.index ?? 0) !== 0) continue;
              const thinking = choice.delta.reasoning_content || choice.delta.reasoning;
              const nextPhase =
                choice.delta.content || choice.delta.tool_calls
                  ? 'generating'
                  : thinking && phase !== 'generating'
                    ? 'thinking'
                    : phase;
              if (nextPhase !== phase) {
                phase = nextPhase;
                progress(phase);
              }
              if (conversation) {
                if (choice.delta.reasoning_content != null)
                  reasoningContent = (reasoningContent ?? '') + choice.delta.reasoning_content;
                if (choice.delta.reasoning != null)
                  reasoning = (reasoning ?? '') + choice.delta.reasoning;
                if (
                  exceeds(
                    (reasoningContent?.length ?? 0) + (reasoning?.length ?? 0),
                    policy.limits.textResultChars,
                  )
                )
                  throw new UpstreamError('RESPONSE_TOO_LARGE');
              } else if (thinking) {
                onReasoning(thinking);
              }
              if (choice.delta.content) {
                text += choice.delta.content;
                if (exceeds(text.length, policy.limits.textResultChars))
                  throw new UpstreamError('RESPONSE_TOO_LARGE');
                delta(choice.delta.content);
              }
              if (conversation && choice.delta.tool_calls !== undefined)
                collector.add(choice.delta.tool_calls);
              if (choice.finish_reason) {
                finished = true;
                finishReason = choice.finish_reason;
              }
            }
            if (chunk.usage) {
              const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
              if (cached > chunk.usage.prompt_tokens) throw new UpstreamError('INVALID_USAGE');
              usage = {
                input: BigInt(chunk.usage.prompt_tokens),
                cached: BigInt(cached),
                output: BigInt(chunk.usage.completion_tokens),
              };
            }
            return hasChatProgress(chunk);
          },
        );
        const toolCalls = conversation ? collector.finish() : [];
        if (finishReason === 'length') throw new UpstreamError('OUTPUT_LIMIT_REACHED');
        if (
          !done ||
          !finished ||
          !usage ||
          (!text && !toolCalls.length) ||
          (conversation && !['stop', 'tool_calls'].includes(finishReason)) ||
          (conversation && (finishReason === 'tool_calls') !== !!toolCalls.length)
        )
          throw new UpstreamError('MISSING_USAGE_OR_RESULT');
        if (conversation)
          text = JSON.stringify({
            content: text,
            toolCalls,
            ...(reasoningContent !== undefined ? { reasoningContent } : {}),
            ...(reasoning !== undefined ? { reasoning } : {}),
          });
        completedResult = {
          status: 'SUCCEEDED',
          actual: textCharge(rates, usage),
          text,
          usage,
          upstreamId,
          latency: Date.now() - started,
        };
        await this.finish(id, completedResult);
      } else {
        sent = true;
        const response = z
          .object({
            data: z
              .array(
                z.object({
                  b64_json: z
                    .string()
                    .max(24 * 1024 * 1024)
                    .optional(),
                  url: z.string().max(4096).optional(),
                }),
              )
              .length(1),
          })
          .parse(
            await this.transport.json({
              ...config,
              endpoint: referenceInputs.length ? 'images/edits' : 'images/generations',
              body: {
                model: selected.providerModel.upstreamId,
                prompt: input.prompt,
                n: 1,
                size,
                quality: input.quality,
                ...(referenceInputs.length && selected.providerModel.imageInput !== 'multipart'
                  ? { images: referenceInputs.map((ref) => ({ image_url: ref.url })) }
                  : {}),
              },
              ...(referenceInputs.length && selected.providerModel.imageInput === 'multipart'
                ? {
                    files: referenceInputs.map((ref) => ({
                      name: ref.name,
                      contentType: ref.contentType,
                      bytes: ref.bytes!,
                    })),
                  }
                : {}),
            }),
          );
        const item = response.data[0]!;
        let bytes: Buffer;
        if (
          item.b64_json &&
          item.b64_json.length % 4 === 0 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(item.b64_json)
        )
          bytes = Buffer.from(item.b64_json, 'base64');
        else if (item.url && this.transport.download)
          bytes = await this.transport.download(item.url, p.timeoutMs);
        else throw new UpstreamError('INVALID_IMAGE');
        imageCount = 1;
        imageType(bytes);
        const output = await this.materials.stageGeneration(original.userId, id, bytes);
        completedResult = {
          status: 'SUCCEEDED',
          actual: imageCharge(rates, input, imageCount),
          imageCount,
          latency: Date.now() - started,
          materialId: output.id,
          asset: output.asset,
        };
        await this.finish(id, completedResult);
      }
    } catch (error) {
      if (!claimed) throw error;
      // A lost database acknowledgement can follow a committed settlement.
      const current = await this.db.aiRequest.findUniqueOrThrow({ where: { id } });
      if (!['RUNNING', 'UNKNOWN'].includes(current.status)) return;
      if (completedResult) {
        try {
          await this.finish(id, completedResult);
          return;
        } catch {
          /* Recover below. */
        }
      }
      if (imageCount) {
        try {
          const output = await this.materials.recoverGeneration(original.userId, id);
          if (output) {
            const rates = creditRatesSchema.parse(original.creditRates);
            if (rates.kind !== 'image-generation')
              throw new Error('INVALID_IMAGE_PRICE', { cause: error });
            await this.finish(id, {
              status: 'SUCCEEDED',
              actual: imageCharge(rates, input, 1),
              imageCount: 1,
              latency: Date.now() - started,
              materialId: output.id,
              asset: output.asset,
            });
            return;
          }
        } catch {
          /* An unavailable original is a failed delivery, not a user debt. */
        }
      }
      const code =
        error instanceof UpstreamError
          ? error.code
          : error instanceof BillingError
            ? 'PRECONDITION_CHANGED'
            : 'INVALID_RESPONSE_OR_STORAGE';
      await this.finish(id, {
        status: 'FAILED',
        actual: 0n,
        text,
        usage,
        imageCount,
        upstreamId,
        latency: Date.now() - started,
        code,
        providerOutcomeUnknown: sent,
      });
    } finally {
      await releaseLease?.();
    }
  }
  finishVideo(
    id: string,
    actionAt: Date,
    result: Pick<
      Parameters<GenerationEngine['finish']>[1],
      | 'status'
      | 'code'
      | 'actual'
      | 'materialId'
      | 'asset'
      | 'videoDuration'
      | 'providerOutcomeUnknown'
    >,
  ) {
    return this.finish(id, { ...result, latency: 0, videoAction: actionAt });
  }
  private async finish(
    id: string,
    result: {
      status: 'SUCCEEDED' | 'FAILED';
      actual?: bigint;
      text?: string;
      usage?: Usage;
      imageCount?: number;
      videoDuration?: number;
      videoAction?: Date;
      upstreamId?: string;
      latency: number;
      code?: string;
      materialId?: string;
      asset?: {
        storageDriver: string;
        bucket: string;
        region: string;
        objectKey: string;
        contentType: string;
        sizeBytes: bigint;
      };
      providerOutcomeUnknown?: boolean;
      expiredAt?: Date;
    },
  ) {
    const request = await this.db.aiRequest.findUniqueOrThrow({ where: { id } });
    await this.db.$transaction(
      async (tx) => {
        await lockAccount(tx, request.userId);
        if (result.videoAction)
          await tx.$queryRaw`SELECT id FROM "GenerationJob" WHERE "requestId" = ${id}::uuid FOR UPDATE`;
        const current = await tx.aiRequest.findUniqueOrThrow({
          where: { id },
          include: { reservation: true, attempts: true, job: true },
        });
        if (
          result.videoAction &&
          (current.purpose !== 'visual-video' ||
            current.job?.nextVideoActionAt?.getTime() !== result.videoAction.getTime())
        )
          return;
        if (
          !['RUNNING', 'UNKNOWN'].includes(current.status) &&
          !(current.status === 'PENDING' && result.expiredAt)
        )
          return;
        if (
          result.expiredAt &&
          ((current.status === 'RUNNING' &&
            (!current.leaseExpiresAt || current.leaseExpiresAt > result.expiredAt)) ||
            (current.status === 'PENDING' &&
              current.createdAt.getTime() + 600000 > result.expiredAt.getTime()))
        )
          return;
        const a = current.attempts[0]!;
        const status = result.status;
        let code = result.code;
        let charged: bigint | undefined;
        if (
          current.reservation?.billingMode === 'RESERVED' &&
          result.actual !== undefined &&
          result.actual > current.reservation.amount
        ) {
          // Old reserved requests cannot charge beyond their original hold.
          result.actual = 0n;
          code = 'USAGE_WAIVED';
        }
        {
          if (current.reservation && ['SETTLED', 'RELEASED'].includes(current.reservation.status))
            charged = current.reservation.settled;
          else if (current.reservation?.billingMode === 'RESERVED')
            charged = (
              await this.credits.settle(
                request.userId,
                id,
                result.actual ?? 0n,
                () => new Date(),
                tx,
              )
            ).settled;
          else {
            try {
              charged = (await this.credits.charge(request.userId, id, result.actual ?? 0n, tx))
                .settled;
            } catch (error) {
              if (!(error instanceof BillingError) || error.status !== 400) throw error;
              charged = (await this.credits.charge(request.userId, id, 0n, tx)).settled;
              code = 'USAGE_WAIVED';
            }
          }
        }
        const encryptedResult = result.text ? this.encrypt(id, result.text, 'result') : undefined;
        await tx.aiRequest.update({
          where: { id },
          data: {
            status,
            errorCode: code ?? null,
            encryptedResult,
            leaseExpiresAt: null,
            completedAt: new Date(),
          },
        });
        if (status === 'FAILED') {
          const refunded = await this.credits.refundFailure(tx, request.userId, id);
          await tx.aiRequest.update({
            where: { id },
            data: {
              failureHandledAt: new Date(),
              failureRefundedCredits: refunded,
            },
          });
        }
        if (result.materialId) await this.materials.finishGeneration(tx, id, result.materialId);
        else if (status === 'FAILED') await this.materials.finishGeneration(tx, id);
        if (a)
          await tx.aiAttempt.update({
            where: { id: a.id },
            data: {
              status,
              errorCode: code ?? null,
              latencyMs: result.latency,
              upstreamRequestId: result.upstreamId,
            },
          });
        if (a && !(await tx.usageRecord.findUnique({ where: { attemptId: a.id } })))
          await tx.usageRecord.create({
            data: {
              userId: request.userId,
              attemptId: a.id,
              inputTokens: result.usage?.input,
              cachedInputTokens: result.usage?.cached,
              outputTokens: result.usage?.output,
              imageCount: result.imageCount,
              usageSource:
                result.usage || result.imageCount
                  ? 'upstream'
                  : result.videoDuration
                    ? 'delivered'
                    : 'unknown',
              priceSnapshot: {
                creditRates: current.creditRates,
                route: a.routeSnapshot,
                providerCost: null,
              },
              rawUsage: result.usage
                ? {
                    inputTokens: result.usage.input.toString(),
                    cachedInputTokens: result.usage.cached.toString(),
                    outputTokens: result.usage.output.toString(),
                  }
                : result.videoDuration
                  ? { videoCount: 1, requestedDurationSeconds: result.videoDuration }
                  : Prisma.JsonNull,
            },
          });
        if (current.job) {
          await tx.generationJob.update({
            where: { id: current.job.id },
            data: {
              status,
              ...(result.videoAction
                ? { nextVideoActionAt: null, videoPhase: null, videoCredential: null }
                : {}),
            },
          });
          if (result.asset)
            await tx.asset.upsert({
              where: { id: result.materialId },
              update: {},
              create: {
                id: result.materialId,
                ...result.asset,
                userId: request.userId,
                jobId: current.job.id,
              },
            });
        }
        await tx.auditLog.create({
          data: {
            actorId: request.userId,
            action: 'generation.finished',
            targetType: 'AiRequest',
            targetId: id,
            detail: {
              status,
              code: code ?? null,
              actualCredits:
                status === 'FAILED' && result.providerOutcomeUnknown
                  ? null
                  : creditsString(result.actual ?? 0n),
              chargedCredits: charged === undefined ? null : creditsString(charged),
              waivedCredits:
                charged === undefined ? null : creditsString((result.actual ?? 0n) - charged),
              upstreamRequestId: result.upstreamId ?? null,
              providerOutcomeUnknown: result.providerOutcomeUnknown ?? false,
              failurePolicy: status === 'FAILED' ? 'PLATFORM_ABSORBS_COST' : null,
            },
          },
        });
      },
      { timeout: 10000 },
    );
  }
  async dispatch(enqueue: (id: string) => Promise<void>) {
    const events = await this.db.outboxEvent.findMany({
      where: { topic: 'generation.image', publishedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    for (const event of events) {
      const { requestId } = z.object({ requestId: z.uuid() }).parse(event.payload);
      await enqueue(requestId);
      await this.db.outboxEvent.updateMany({
        where: { id: event.id, publishedAt: null },
        data: { publishedAt: new Date() },
      });
    }
  }
  async recover(now = new Date()) {
    const stale = await this.db.aiRequest.findMany({
      where: {
        encryptedInput: { not: null },
        purpose: { not: 'visual-video' },
        OR: [
          { status: 'RUNNING', leaseExpiresAt: { lte: now } },
          { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - 600000) } },
        ],
      },
      take: 100,
    });
    for (const r of stale) {
      try {
        const output =
          r.status === 'RUNNING'
            ? await this.materials.recoverGeneration(r.userId, r.id).catch(() => null)
            : null;
        await this.finish(r.id, {
          status: output ? 'SUCCEEDED' : 'FAILED',
          actual: 0n,
          code: output
            ? 'RECOVERED_RESULT_NO_CHARGE'
            : r.status === 'RUNNING'
              ? 'PROCESS_INTERRUPTED'
              : 'QUEUE_EXPIRED',
          latency: 0,
          expiredAt: now,
          providerOutcomeUnknown: r.status === 'RUNNING',
          ...(output ? { materialId: output.id, asset: output.asset, imageCount: 1 } : {}),
        });
      } catch {
        /* A database outage is retried by maintenance, never by the model. */
      }
    }
    await this.resolveFailures();
  }
  async resolveFailures(userId?: string) {
    const requests = await this.db.aiRequest.findMany({
      where: {
        ...(userId ? { userId } : {}),
        purpose: { not: 'visual-video' },
        OR: [{ status: 'UNKNOWN' }, { status: 'FAILED', failureHandledAt: null }],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    for (const r of requests) {
      try {
        if (r.status === 'UNKNOWN') {
          const output = await this.materials.recoverGeneration(r.userId, r.id).catch(() => null);
          await this.finish(r.id, {
            status: output ? 'SUCCEEDED' : 'FAILED',
            actual: 0n,
            latency: 0,
            code: output ? 'RECOVERED_RESULT_NO_CHARGE' : (r.errorCode ?? 'GENERATION_FAILED'),
            providerOutcomeUnknown: true,
            ...(output ? { materialId: output.id, asset: output.asset, imageCount: 1 } : {}),
          });
        } else
          await this.db.$transaction(async (tx) => {
            await lockAccount(tx, r.userId);
            const current = await tx.aiRequest.findUniqueOrThrow({
              where: { id: r.id },
              include: { reservation: true },
            });
            if (current.status !== 'FAILED' || current.failureHandledAt) return;
            if (
              current.reservation?.billingMode === 'RESERVED' &&
              ['HELD', 'RECONCILIATION'].includes(current.reservation.status)
            )
              await this.credits.settle(r.userId, r.id, 0n, () => new Date(), tx);
            const refunded = await this.credits.refundFailure(tx, r.userId, r.id);
            await tx.aiRequest.update({
              where: { id: r.id },
              data: { failureHandledAt: new Date(), failureRefundedCredits: refunded },
            });
            await this.materials.finishGeneration(tx, r.id);
            await tx.auditLog.create({
              data: {
                action: 'generation.failure_resolved',
                targetType: 'AiRequest',
                targetId: r.id,
                detail: {
                  refundedCredits: creditsString(refunded),
                  policy: 'PLATFORM_ABSORBS_COST',
                },
              },
            });
          });
      } catch {
        /* Retry local settlement later; never repeat a model invocation. */
      }
    }
  }
  async reconcile(
    userId: string,
    sessionId: string,
    id: string,
    actual: bigint,
    reason: string,
    outcome: 'succeeded' | 'failed',
  ) {
    if (outcome === 'failed' && actual !== 0n) invalid('失败调用不收取积分');
    return this.db.$transaction(
      async (tx) => {
        await this.authorize(tx, userId, sessionId, true);
        const request = await tx.aiRequest.findUnique({
          where: { id },
          include: { reservation: true, job: { include: { assets: true } } },
        });
        if (!request) invalid('请求不存在', 404);
        await lockAccount(tx, request.userId);
        const current = await tx.aiRequest.findUniqueOrThrow({ where: { id } });
        if (current.status !== 'UNKNOWN') invalid('仅等待核对的请求允许登记', 409);
        const receipt =
          request.reservation?.billingMode === 'RESERVED'
            ? await this.credits.settle(request.userId, id, actual, () => new Date(), tx)
            : await this.credits.charge(request.userId, id, actual, tx);
        if (
          outcome === 'succeeded' &&
          !request.encryptedResult &&
          !request.job?.assets.length &&
          !(await tx.material.count({ where: { requestId: id, state: 'READY' } }))
        )
          invalid('没有可用结果，不能登记为生成完成');
        const status = outcome === 'succeeded' ? 'SUCCEEDED' : 'FAILED';
        await tx.aiRequest.update({
          where: { id },
          data: { status, completedAt: new Date(), errorCode: 'MANUALLY_RECONCILED' },
        });
        await tx.aiAttempt.updateMany({ where: { requestId: id }, data: { status } });
        await tx.generationJob.updateMany({ where: { requestId: id }, data: { status } });
        if (outcome === 'failed') await this.materials.finishGeneration(tx, id);
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'generation.reconciled',
            targetType: 'AiRequest',
            targetId: id,
            detail: {
              actualCredits: creditsString(actual),
              chargedCredits: creditsString(receipt.settled),
              waivedCredits: creditsString(actual - receipt.settled),
              reason,
              outcome,
            },
          },
        });
        return { status, actualCredits: creditsString(actual) };
      },
      { timeout: 10000 },
    );
  }
}
function imageType(bytes: Buffer) {
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw new UpstreamError('INVALID_IMAGE');
  if (
    bytes.length >= 45 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND' &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(16) <= 8192 &&
    bytes.readUInt32BE(20) > 0 &&
    bytes.readUInt32BE(20) <= 8192
  )
    return { extension: 'png', contentType: 'image/png' };
  if (
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes[bytes.length - 2] === 255 &&
    bytes[bytes.length - 1] === 217
  )
    return { extension: 'jpg', contentType: 'image/jpeg' };
  if (
    bytes.length >= 20 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP' &&
    bytes.readUInt32LE(4) + 8 === bytes.length
  )
    return { extension: 'webp', contentType: 'image/webp' };
  throw new UpstreamError('INVALID_IMAGE');
}
