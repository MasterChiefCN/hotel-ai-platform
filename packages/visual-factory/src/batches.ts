import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount, requireActiveSubscription, spendableGrants } from '../../billing/src/credits';
import { readPlanFeatures } from '../../billing/src/plan-features';
import { BATCH_RETOUCH_DISABLED } from '../../contracts/src/billing';
import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
import { parseCredits } from '../../contracts/src/credits';
import type {
  VisualBatchView,
  VisualBatchSummary,
  VisualForm,
} from '../../contracts/src/visual-factory';
import type { GenerationPolicy } from '../../contracts/src/generation-limits';
import { generationPolicy, checkChars } from '../../generation/src/limits';
import { globalModels } from '../../generation/src/settings';
import { decryptSecret, encryptSecret } from '../../security/src';
import {
  compileVisualPrompt,
  retiredVisualTemplateKeys,
  sceneSchema,
  visualConfigSchema,
  visualFormSchema,
  visualMaterialIds,
  validTablewareReference,
} from './templates';
import { VisualFactory, templateView } from './service';

const inputSchema = z
  .object({
    form: visualFormSchema,
    idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
  })
  .strict();
type Snapshot = {
  form: VisualForm;
  modelId: string;
  creditsPerImage: string;
  policy: GenerationPolicy;
};
function fail(message: string, status = 400): never {
  throw new BillingError(status, message);
}

/** Only creates ordinary generation requests; delivery, recovery and billing remain in GenerationEngine. */
export class VisualBatches {
  private dispatchCursor?: { id: string; createdAt: Date };
  private dispatchUntil?: { id: string; createdAt: Date };
  constructor(readonly factory: VisualFactory) {}
  get engine() {
    return this.factory.engine;
  }
  get db() {
    return this.engine.db;
  }
  private decode(id: string, encrypted: string): Snapshot {
    return JSON.parse(
      decryptSecret(
        encrypted,
        this.engine.env.CHANNEL_ENCRYPTION_KEY,
        'visual-batch:' + id + ':v1',
      ),
    );
  }
  async create(userId: string, sessionId: string, body: unknown) {
    const parsed = inputSchema.safeParse(body);
    if (!parsed.success) fail('批量参数无效，请检查输入');
    const q = parsed.data;
    delete q.form.style;
    delete q.form.modelId;
    const hash = createHash('sha256').update(JSON.stringify(q.form)).digest('hex');
    const id = await this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, userId, sessionId);
        const creditEpoch = await lockAccount(tx, userId);
        const old = await tx.visualBatch.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
        });
        if (old) {
          if (old.payloadHash !== hash) fail('同一幂等标识的参数不同', 409);
          return old.id;
        }
        const period = await requireActiveSubscription(tx, userId);
        const limit =
          readPlanFeatures(period.entitlements).batchRetouchLimit ?? REFERENCE_MAX_FILES;
        if (limit === 0) fail(BATCH_RETOUCH_DISABLED, 403);
        if (q.form.materialIds.length > limit) fail(`当前套餐每批最多处理 ${limit} 张原图`);
        const version = await tx.visualTemplateVersion.findUnique({
          where: { id: q.form.templateVersionId },
          include: { template: true },
        });
        if (!version) fail('卡片不存在', 404);
        await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${version.templateId}::uuid FOR SHARE`;
        const head = await tx.visualTemplate.findUniqueOrThrow({
          where: { id: version.templateId },
        });
        if (
          !head.enabled ||
          head.currentVersionId !== version.id ||
          retiredVisualTemplateKeys.includes(head.key)
        )
          fail('卡片已变化，请刷新', 409);
        const config = visualConfigSchema.parse(version.config);
        if (!validTablewareReference(config, q.form))
          fail('餐具参考图仅可用于更换餐具，且不能与菜品原图相同');
        const scene = sceneSchema.parse(head.scene);
        if (!config.allowBatch || config.referenceMode === 'compose' || scene === 'free')
          fail('此卡片未开启批量修图');
        if (!q.form.materialIds.length || q.form.instruction) fail('请选择待处理图片');
        if (q.form.selectedOptionIds.some((id) => !config.options.some((o) => o.id === id)))
          fail('可选要求已变化，请刷新', 409);
        if (scene === 'promo' && !q.form.description) fail('请填写宣传主题');
        const queued = await tx.visualBatchItem.count({
          where: { userId, creationId: null, error: null },
        });
        if (queued + q.form.materialIds.length > REFERENCE_MAX_FILES)
          fail('最多排队三十张图片，请等待当前批次完成', 429);
        const settings = await globalModels(tx);
        const model = (await this.engine.models(tx)).find(
          (m) => m.id === settings.imageModelId && m.kind === 'image-generation',
        );
        if (!model || model.maxReferenceImages < 1) fail('图片服务暂不可用或不支持修图', 409);
        if (q.form.tablewareMaterialId && model.maxReferenceImages < 2)
          fail('当前图片服务不支持同时使用菜品图和餐具参考图', 409);
        if (q.form.size !== 'auto' && !model.imageSizes.includes(q.form.size))
          fail('不支持所选图片比例');
        if (model.rates.kind !== 'image-generation') fail('图片服务配置无效', 409);
        const price = config.creditsPerImage ?? model.rates.creditsPerImage;
        if (parseCredits(price) > 0n) {
          const grants = await spendableGrants(tx, userId, creditEpoch, new Date());
          if (!grants.length) fail('可用积分不足', 402);
        }
        // Same material lock used by deletion; queued originals cannot disappear unnoticed.
        await this.engine.materials.lock(tx, userId);
        await this.engine.references.check(tx, userId, visualMaterialIds(q.form));
        const policy = await generationPolicy(tx);
        checkChars(config.prompt, policy.limits.templatePromptChars, '模板提示词');
        const form = { ...q.form, description: scene === 'promo' ? q.form.description : '' };
        checkChars(
          compileVisualPrompt(
            scene,
            config,
            { ...form, materialIds: [form.materialIds[0]!] },
            false,
          ),
          policy.limits.imagePromptChars,
          '完整提示词',
        );
        const id = randomUUID();
        const snapshot: Snapshot = { form, modelId: model.id, creditsPerImage: price, policy };
        await tx.visualBatch.create({
          data: {
            id,
            userId,
            sessionId,
            templateVersionId: version.id,
            tablewareMaterialId: q.form.tablewareMaterialId,
            creditEpoch,
            idempotencyKey: q.idempotencyKey,
            payloadHash: hash,
            encryptedInput: encryptSecret(
              JSON.stringify(snapshot),
              this.engine.env.CHANNEL_ENCRYPTION_KEY,
              'visual-batch:' + id + ':v1',
            ),
          },
        });
        await tx.visualBatchItem.createMany({
          data: form.materialIds.map((materialId, position) => ({
            batchId: id,
            userId,
            materialId,
            position,
          })),
        });
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'visual.batch.created',
            targetType: 'VisualBatch',
            targetId: id,
            detail: { count: form.materialIds.length, templateVersionId: version.id },
          },
        });
        return id;
      },
      { timeout: 10000 },
    );
    return this.detail(userId, id);
  }
  async list(userId: string): Promise<VisualBatchSummary[]> {
    const rows = await this.db.visualBatch.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      include: { templateVersion: true, _count: { select: { items: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      name: visualConfigSchema.parse(row.templateVersion.config).name,
      createdAt: row.createdAt.toISOString(),
      itemCount: row._count.items,
    }));
  }
  async detail(userId: string, id: string): Promise<VisualBatchView> {
    const batch = await this.db.visualBatch.findFirst({
      where: { id, userId },
      include: {
        templateVersion: { include: { template: true } },
        items: {
          orderBy: { position: 'asc' },
          include: {
            creation: { include: { revisions: { orderBy: { sequence: 'asc' }, take: 1 } } },
          },
        },
      },
    });
    if (!batch) fail('批量任务不存在', 404);
    return {
      id: batch.id,
      createdAt: batch.createdAt.toISOString(),
      template: templateView(batch.templateVersion.template, batch.templateVersion),
      form: this.decode(batch.id, batch.encryptedInput).form,
      items: await Promise.all(
        batch.items.map(async (item) => {
          const r = item.creation?.revisions[0];
          const generation = r ? await this.engine.view(r.requestId, userId) : null;
          const output = r
            ? await this.db.material.findFirst({
                where: { userId, requestId: r.requestId, source: 'AIGC', state: 'READY' },
              })
            : null;
          return {
            id: item.id,
            position: item.position,
            materialId: item.materialId,
            creationId: item.creation?.deletedAt ? null : item.creationId,
            status: generation?.status ?? (item.error ? 'FAILED' : 'QUEUED'),
            error: item.error,
            charged: generation?.charged ?? '0.00',
            thumbnailUrl: output
              ? (await this.engine.materials.detail(userId, output.id)).thumbnailUrl
              : null,
          };
        }),
      ),
    };
  }
  /** Safe to run in multiple Workers: stable item keys and transactional attachment prevent duplicates. */
  async tick() {
    const waiting = { items: { some: { creationId: null, error: null } } };
    // Freeze each scan's end so new batches cannot postpone a return to older pending items.
    this.dispatchUntil ??=
      (await this.db.visualBatch.findFirst({
        where: waiting,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, createdAt: true },
      })) ?? undefined;
    if (!this.dispatchUntil) return;
    const until = this.dispatchUntil;
    const cursor = this.dispatchCursor;
    // Advance even past rate-limited batches; each tick still inspects at most thirty.
    const rows = await this.db.visualBatch.findMany({
      where: {
        ...waiting,
        AND: [
          {
            OR: [
              { createdAt: { lt: until.createdAt } },
              { createdAt: until.createdAt, id: { lte: until.id } },
            ],
          },
          ...(cursor
            ? [
                {
                  OR: [
                    { createdAt: { gt: cursor.createdAt } },
                    { createdAt: cursor.createdAt, id: { gt: cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 30,
      include: {
        items: { where: { creationId: null, error: null }, orderBy: { position: 'asc' }, take: 1 },
      },
    });
    for (const batch of rows) {
      this.dispatchCursor = { id: batch.id, createdAt: batch.createdAt };
      const item = batch.items[0]!;
      const snapshot = this.decode(batch.id, batch.encryptedInput);
      try {
        await this.factory.submit(
          batch.userId,
          batch.sessionId,
          {
            form: { ...snapshot.form, materialIds: [item.materialId] },
            idempotencyKey: 'visual-batch-' + item.id,
          },
          undefined,
          undefined,
          {
            id: item.id,
            batchId: batch.id,
            modelId: snapshot.modelId,
            creditsPerImage: snapshot.creditsPerImage,
            policy: snapshot.policy,
          },
        );
      } catch (error) {
        if (!(error instanceof BillingError)) throw error; // Infrastructure failure: retry dispatch, never the upstream call.
        if (error.status === 429) continue;
        await this.db.visualBatchItem.updateMany({
          where: { id: item.id, creationId: null, error: null },
          data: { error: error.message.slice(0, 200) },
        });
      }
    }
    if (rows.length < 30 || rows.at(-1)?.id === until.id) {
      this.dispatchCursor = undefined;
      this.dispatchUntil = undefined;
    }
  }
}
