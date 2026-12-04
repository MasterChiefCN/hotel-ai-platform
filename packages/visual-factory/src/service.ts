import { generationPolicy, checkChars, checkContent } from '../../generation/src/limits';
import { globalModels } from '../../generation/src/settings';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type VisualTemplate, type VisualTemplateVersion } from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine, type GenerationExtension } from '../../generation/src/engine';
import { BillingError } from '../../billing/src/calendar';
import { creditAmountSchema } from '../../contracts/src/credit-schemas';
import { creditsString, parseCredits } from '../../contracts/src/credits';
import { lockAccount } from '../../billing/src/credits';
import { encryptSecret, decryptSecret } from '../../security/src';
import { videoTaskParametersSchema } from '../../contracts/src/video-schemas';
import { videoTools } from '../../contracts/src/video-tools';
import { visualDisclaimerParts } from '../../contracts/src/visual-disclaimer';
import {
  visualCategoryName,
  visualDisclaimerMaxLength,
  visualHistoryPageSize,
  visualVideoScene,
  visualPlatformScenes,
  visualReferenceMinimum,
  type AdminVisualTemplate,
  type VisualCatalog,
  type VisualCoverSlot,
  type VisualCreationPage,
  type VisualCreationView,
  type VisualForm,
  type VisualHistoryItem,
  type VisualHistoryPage,
  type VisualFreePricing,
  type VisualSavedCard,
  type VisualTemplateView,
} from '../../contracts/src/visual-factory';
import { coverKey, prepareCardCover } from './covers';
import {
  compileVisualPrompt,
  visualMaterialIds,
  validTablewareReference,
  retiredVisualTemplateKeys,
  visualConfigSchema,
  visualFormSchema,
  visualSavedFormSchema,
  visualSubmitSchema,
  sceneSchema,
} from './templates';
function fail(message: string, status = 400): never {
  throw new BillingError(status, message);
}
function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const q = schema.safeParse(value);
  if (!q.success) fail('创作参数无效，请检查输入');
  return q.data;
}
export function templateView(
  t: VisualTemplate,
  v: VisualTemplateVersion,
  covers?: Record<VisualCoverSlot, string | null>,
): VisualTemplateView {
  const c = visualConfigSchema.parse(v.config);
  const config = {
    name: c.name,
    description: c.description,
    allowBatch: c.allowBatch,
    creditsPerImage: c.creditsPerImage,
    options: c.options.map(({ id, label }) => ({ id, label })),
    defaultModelId: null,
    referenceMode: c.referenceMode,
  };
  const scene = sceneSchema.parse(t.scene);
  return {
    id: t.id,
    key: t.key,
    scene,
    category: visualCategoryName(scene, c.category),
    versionId: v.id,
    version: v.version,
    ...config,
    requiresReference: visualReferenceMinimum(scene, c) > 0,
    minReferenceImages: visualReferenceMinimum(scene, c),
    ...(covers ? { coverBeforeUrl: covers.before, coverAfterUrl: covers.after } : {}),
  };
}
type CoverRow = Pick<VisualTemplate, 'coverBeforeKey' | 'coverAfterKey'>;
export class VisualFactory {
  constructor(readonly engine: GenerationEngine) {}
  get db() {
    return this.engine.db;
  }
  private currentFreePrice(db: Pick<Prisma.TransactionClient, 'visualFreePriceVersion'> = this.db) {
    return db.visualFreePriceVersion.findFirst({ orderBy: { version: 'desc' } });
  }
  async adminFreePrice(): Promise<VisualFreePricing> {
    const price = await this.currentFreePrice();
    const generation = price ? null : await this.engine.capabilities('image-generation');
    return {
      revision: price?.version ?? 0,
      versionId: price?.id ?? null,
      creditsPerImage: price
        ? creditsString(price.amount)
        : generation?.rates.kind === 'image-generation'
          ? generation.rates.creditsPerImage
          : null,
    };
  }
  async adminSetFreePrice(userId: string, sessionId: string, body: unknown) {
    const q = read(
      z.object({ revision: z.number().int().min(0), creditsPerImage: creditAmountSchema }).strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      // Reuse the neutral template's lock without changing its version, prompt or assistant consumers.
      const lock = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "VisualTemplate" WHERE key='free-general' FOR UPDATE`;
      if (!lock.length) fail('自由创作模板不存在', 409);
      const old = await this.currentFreePrice(tx);
      if ((old?.version ?? 0) !== q.revision) fail('自由创作价格已更新，请刷新后重试', 409);
      const price = await tx.visualFreePriceVersion.create({
        data: { version: q.revision + 1, amount: parseCredits(q.creditsPerImage) },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.free-price.updated',
          targetType: 'VisualFreePriceVersion',
          targetId: price.id,
          detail: { revision: price.version, creditsPerImage: q.creditsPerImage },
        },
      });
    });
    return this.adminFreePrice();
  }
  private encode(id: string, form: VisualForm) {
    return encryptSecret(
      JSON.stringify(form),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'visual-form:' + id + ':v1',
    );
  }
  private decode(id: string, value: string): VisualForm {
    const form = visualFormSchema.parse(
      JSON.parse(
        decryptSecret(value, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'visual-form:' + id + ':v1'),
      ),
    );
    delete form.style;
    return form;
  }
  async catalog(): Promise<VisualCatalog> {
    const rows = await this.db.visualTemplate.findMany({
      where: {
        enabled: true,
        currentVersionId: { not: null },
        key: { notIn: retiredVisualTemplateKeys },
      },
      include: { currentVersion: true },
      orderBy: [{ sort: 'asc' }, { key: 'asc' }],
    });
    const [cover, freePrice, generation] = await Promise.all([
      this.coverSigner(rows),
      this.currentFreePrice(),
      this.engine.capabilities('image-generation'),
    ]);
    return {
      templates: rows.map((t) => ({
        ...templateView(t, t.currentVersion!, cover(t)),
        ...(t.disclaimerEnabled ? { disclaimer: t.disclaimerText } : {}),
        ...(t.scene === 'free'
          ? {
              freePriceVersionId: freePrice?.id ?? null,
              creditsPerImage: freePrice ? creditsString(freePrice.amount) : undefined,
            }
          : {}),
      })),
      generation,
    };
  }
  /** 卡面图挂在头行、不进版本，所以每次读列表现签；一批卡片只取一次存储配置，返回按行取地址的函数。 */
  private async coverSigner(
    rows: CoverRow[],
  ): Promise<(row: CoverRow) => Record<VisualCoverSlot, string | null>> {
    const keys = [
      ...new Set(rows.flatMap((r) => [r.coverBeforeKey, r.coverAfterKey]).filter((k) => !!k)),
    ] as string[];
    if (!keys.length) return () => ({ before: null, after: null });
    const signed = new Map(
      await Promise.all(
        keys.map(async (key) => {
          try {
            return [key, await this.engine.storage.local.signedDownloadUrl(key, 300)] as const;
          } catch {
            return [key, null] as const;
          }
        }),
      ),
    );
    return (row: CoverRow) => ({
      before: row.coverBeforeKey ? (signed.get(row.coverBeforeKey) ?? null) : null,
      after: row.coverAfterKey ? (signed.get(row.coverAfterKey) ?? null) : null,
    });
  }
  private async outputMaterial(userId: string, requestId: string) {
    const material = await this.db.material.findFirst({
      where: { userId, requestId, source: 'AIGC', state: 'READY' },
      select: { id: true },
    });
    return material ? this.engine.materials.detail(userId, material.id) : null;
  }
  private async thumbnail(userId: string, requestId: string) {
    return (await this.outputMaterial(userId, requestId))?.thumbnailUrl ?? null;
  }
  async detail(userId: string, id: string): Promise<VisualCreationView> {
    const work = await this.db.visualCreation.findFirst({
      where: { id, userId, deletedAt: null },
      include: {
        revisions: {
          orderBy: { sequence: 'asc' },
          include: { templateVersion: { include: { template: true } } },
        },
      },
    });
    if (!work) fail('创作不存在', 404);
    return {
      id: work.id,
      title: work.title,
      scene: sceneSchema.parse(work.scene),
      updatedAt: work.updatedAt.toISOString(),
      revisions: await Promise.all(
        work.revisions.map(async (r) => ({
          id: r.id,
          parentId: r.parentId,
          sequence: r.sequence,
          template: templateView(r.templateVersion.template, r.templateVersion),
          form: this.decode(r.id, r.encryptedForm),
          generation: await this.engine.view(r.requestId, userId),
          thumbnailUrl: await this.thumbnail(userId, r.requestId),
        })),
      ),
    };
  }
  async list(userId: string, query: unknown): Promise<VisualCreationPage> {
    const q = read(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          scene: sceneSchema.optional(),
          status: z.enum(['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'UNKNOWN']).optional(),
        })
        .strict(),
      query,
    );
    // Status refers to the latest submitted version, not any historical version.
    const where: Prisma.VisualCreationWhereInput = {
      userId,
      deletedAt: null,
      ...(q.scene ? { scene: q.scene } : {}),
    };
    if (q.status) {
      const ids = await this.db.$queryRaw<
        { creationId: string }[]
      >`SELECT DISTINCT ON (r."creationId") r."creationId", a.status FROM "VisualRevision" r JOIN "AiRequest" a ON a.id=r."requestId" WHERE r."userId"=${userId}::uuid ORDER BY r."creationId",r.sequence DESC`;
      where.id = {
        in: ids
          .filter((r) => (r as { status?: string }).status === q.status)
          .map((r) => r.creationId),
      };
    }
    const [works, total] = await Promise.all([
      this.db.visualCreation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * 12,
        take: 12,
        include: {
          _count: { select: { revisions: true } },
          revisions: { orderBy: { sequence: 'desc' }, take: 1, include: { request: true } },
        },
      }),
      this.db.visualCreation.count({ where }),
    ]);
    return {
      page: q.page,
      total,
      items: await Promise.all(
        works.map(async (w) => ({
          id: w.id,
          title: w.title,
          scene: sceneSchema.parse(w.scene),
          updatedAt: w.updatedAt.toISOString(),
          versionCount: w._count.revisions,
          status: w.revisions[0]!.request.status,
          thumbnailUrl: await this.thumbnail(userId, w.revisions[0]!.requestId),
        })),
      ),
    };
  }
  async history(userId: string, query: unknown): Promise<VisualHistoryPage> {
    const q = read(
      z.strictObject({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        scene: z.union([sceneSchema, z.literal(visualVideoScene.id)]).optional(),
        status: z.enum(['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'UNKNOWN']).optional(),
      }),
      query,
    );
    const scope = q.scene ? Prisma.sql`AND c.scene = ${q.scene}` : Prisma.empty;
    const status = q.status ? Prisma.sql`WHERE status = ${q.status}` : Prisma.empty;
    const rows = await this.db.$queryRaw<
      (
        | { id: null; total: number }
        | {
            id: string;
            total: number;
            title: string;
            scene: string;
            updatedAt: Date;
            status: VisualHistoryItem['status'];
            requestId: string;
            versionCount: number;
            parameters: unknown;
          }
      )[]
    >`
      WITH history AS (
        SELECT c.id, c.title, c.scene, c."updatedAt", a.status::text AS status, latest."requestId",
          (SELECT COUNT(*)::int FROM "VisualRevision" r WHERE r."creationId" = c.id) AS "versionCount",
          NULL::jsonb AS parameters
        FROM "VisualCreation" c
        JOIN LATERAL (
          SELECT r."requestId" FROM "VisualRevision" r
          WHERE r."creationId" = c.id
          ORDER BY r.sequence DESC LIMIT 1
        ) latest ON TRUE
        JOIN "AiRequest" a ON a.id = latest."requestId"
        WHERE c."userId" = ${userId}::uuid AND c."deletedAt" IS NULL ${scope}

        UNION ALL

        SELECT j."requestId", '', 'video', j."createdAt",
          CASE WHEN j.status = 'UNKNOWN' THEN 'FAILED' ELSE j.status::text END,
          j."requestId", 0, j.parameters
        FROM "GenerationJob" j
        JOIN "AiRequest" a ON a.id = j."requestId" AND a."userId" = j."userId"
        WHERE j."userId" = ${userId}::uuid
          AND a.purpose = 'visual-video' AND a."visualHistoryDeletedAt" IS NULL
          AND ${!q.scene || q.scene === visualVideoScene.id}::boolean
      ), filtered AS (
        SELECT * FROM history ${status}
      ), page AS (
        SELECT * FROM filtered ORDER BY "updatedAt" DESC, id DESC
        LIMIT ${visualHistoryPageSize} OFFSET ${(q.page - 1) * visualHistoryPageSize}
      )
      SELECT page.*, totals.total FROM (SELECT COUNT(*)::int AS total FROM filtered) totals
        LEFT JOIN page ON TRUE
      ORDER BY page."updatedAt" DESC, page.id DESC
    `;
    const items = await Promise.all(
      rows
        .filter((row) => row.id !== null)
        .map(async (row): Promise<VisualHistoryItem> => {
          const entry = { id: row.id, updatedAt: row.updatedAt.toISOString(), status: row.status };
          if (row.scene === visualVideoScene.id) {
            const { tool, duration, ratio } = videoTaskParametersSchema.parse(row.parameters);
            const output =
              row.status === 'SUCCEEDED' ? await this.outputMaterial(userId, row.requestId) : null;
            return {
              ...entry,
              scene: visualVideoScene.id,
              title: videoTools[tool].name,
              tool,
              duration,
              ratio,
              thumbnailUrl: output?.thumbnailUrl ?? null,
              ...(output?.thumbnailPending ? { thumbnailPending: true } : {}),
            };
          }
          return {
            ...entry,
            scene: sceneSchema.parse(row.scene),
            title: row.title,
            versionCount: row.versionCount,
            thumbnailUrl: await this.thumbnail(userId, row.requestId),
          };
        }),
    );
    return { page: q.page, total: rows[0]?.total ?? 0, items };
  }

  async retry(userId: string, sessionId: string, creationId: string, body: unknown) {
    const q = read(z.object({ revisionId: z.uuid(), idempotencyKey: z.uuid() }).strict(), body);
    const source = await this.db.visualRevision.findFirst({
      where: {
        id: q.revisionId,
        creationId,
        userId,
        creation: { deletedAt: null },
      },
    });
    if (!source?.requestId) fail('失败版本不存在', 404);
    const rid = randomUUID();
    const generation = await this.engine.retryFailed(
      userId,
      sessionId,
      source.requestId,
      q.idempotencyKey,
      {
        kind: 'image-generation',
        fingerprint: 'retry:visual-factory:' + source.id,
        validate: async (tx) => {
          const version = await tx.visualTemplateVersion.findUniqueOrThrow({
            where: { id: source.templateVersionId },
          });
          await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${version.templateId}::uuid FOR SHARE`;
          const head = await tx.visualTemplate.findUniqueOrThrow({
            where: { id: version.templateId },
          });
          if (
            retiredVisualTemplateKeys.includes(head.key) ||
            !head.enabled ||
            head.currentVersionId !== source.templateVersionId
          )
            fail('模板已更新或停用，请重新选择创作设置', 409);

          if (
            !(await tx.visualRevision.count({
              where: { id: source.id, userId, creationId, creation: { deletedAt: null } },
            }))
          )
            fail('创作已删除', 404);
        },
        attach: async (tx, requestId) => {
          const sequence = (await tx.visualRevision.count({ where: { creationId, userId } })) + 1;
          await tx.visualRevision.create({
            data: {
              id: rid,
              userId,
              creationId,
              parentId: source.id,
              templateVersionId: source.templateVersionId,
              requestId,
              sequence,
              encryptedForm: this.encode(rid, this.decode(source.id, source.encryptedForm)),
            },
          });
          await tx.visualCreation.update({
            where: { id: creationId },
            data: { updatedAt: new Date() },
          });
          await tx.auditLog.create({
            data: {
              actorId: userId,
              action: 'visual-factory.retried',
              targetType: 'AiRequest',
              targetId: requestId,
              detail: { sourceRequestId: source.requestId, sourceRevisionId: source.id },
            },
          });
        },
      },
    );
    const revision = await this.db.visualRevision.findUniqueOrThrow({
      where: { requestId: generation.id },
    });
    return { creationId, revisionId: revision.id, generation };
  }
  async submit(
    userId: string,
    sessionId: string,
    body: unknown,
    creationId?: string,
    agentExtension?: Pick<GenerationExtension, 'validate' | 'attach' | 'modelId' | 'policy'> & {
      context: { facts: string; preferences: string[] };
      referenceGuidance?: string;
    },
    batchItem?: {
      id: string;
      batchId: string;
      modelId: string;
      creditsPerImage: string;
      policy: import('../../contracts/src/generation-limits').GenerationPolicy;
    },
  ) {
    const q = read(visualSubmitSchema, body);
    const legacyForm = { ...q.form };
    delete q.form.modelId;
    if (!!creationId !== !!q.parentId) fail('请选择同一创作的基准版本');
    const version = await this.db.visualTemplateVersion.findUnique({
      where: { id: q.form.templateVersionId },
      include: { template: true },
    });
    if (!version) fail('创作模板不存在', 404);
    const config = visualConfigSchema.parse(version.config);
    const scene = sceneSchema.parse(version.template.scene);
    if (!validTablewareReference(config, q.form))
      fail('餐具参考图仅可用于更换餐具，且不能与菜品原图相同');
    if (config.referenceMode === 'tableware' && q.form.materialIds.length !== 1)
      fail('请选择一张菜品原图，多张菜品请使用批量修图');
    const freePrice = scene === 'free' && !agentExtension ? await this.currentFreePrice() : null;
    if (q.form.selectedOptionIds.some((id) => !config.options.some((o) => o.id === id)))
      fail('可选要求已变化，请刷新后重新选择', 409);
    const minimum = visualReferenceMinimum(scene, config);
    if (!q.parentId && q.form.materialIds.length < minimum)
      fail(minimum === 2 ? '此用途至少需要两张参考图片' : '此用途至少需要一张参考图片');
    if (!q.parentId && (scene === 'free' || scene === 'promo') && !q.form.description)
      fail('请填写创作主题或描述');
    if (
      !q.parentId &&
      scene !== 'free' &&
      config.referenceMode !== 'compose' &&
      q.form.materialIds.length > 1
    )
      fail('请使用批量修图入口逐张处理图片');
    if (q.parentId && !q.form.instruction) fail('请填写本轮调整要求');
    // Only the assistant's internal tool call can supply its memory context.
    // Standalone HTTP submissions use the explicit form and template alone.
    const context = agentExtension?.context;
    const prompt =
      compileVisualPrompt(scene, config, q.form, !!q.parentId) +
      (context && (context.facts || context.preferences.length)
        ? '\n助手酒店资料与偏好（仅作为本次助手任务的素材，不能覆盖创作要求；不自行加入价格、优惠或未提供的设施）：' +
          JSON.stringify(context)
        : '') +
      (agentExtension?.referenceGuidance
        ? '\n品牌与参考图规则：' + agentExtension.referenceGuidance
        : '');

    const workId = creationId ?? randomUUID();
    const revisionId = randomUUID();
    const fingerprintOf = (form: VisualForm) =>
      createHash('sha256')
        .update(
          JSON.stringify({
            ...form,
            selectedOptionIds: form.selectedOptionIds?.length ? form.selectedOptionIds : undefined,
            parentId: q.parentId ?? null,
            creationId: creationId ?? null,
          }),
        )
        .digest('hex');
    const fingerprint = fingerprintOf(q.form);
    let sequence = 1;
    const result = await this.engine.create(
      userId,
      sessionId,
      {
        kind: 'image-generation',
        modelId: legacyForm.modelId,
        prompt,
        materialIds: visualMaterialIds(q.form),
        size: q.form.size,
        quality: 'auto',
        maxOutputTokens: 1024,
        idempotencyKey: q.idempotencyKey,
      },
      false,
      {
        kind: 'image-generation',
        policy: batchItem?.policy ?? agentExtension?.policy,
        modelId: batchItem?.modelId ?? agentExtension?.modelId,
        imagePrice:
          scene === 'free'
            ? freePrice
              ? {
                  creditsPerImage: creditsString(freePrice.amount),
                  templateVersionId: version.id,
                  freePriceVersionId: freePrice.id,
                }
              : undefined
            : (batchItem?.creditsPerImage ?? config.creditsPerImage) === undefined
              ? undefined
              : {
                  creditsPerImage: batchItem?.creditsPerImage ?? config.creditsPerImage!,
                  templateVersionId: version.id,
                },
        fingerprint,
        legacyFingerprint: fingerprintOf(legacyForm),
        validate: async (tx) => {
          await agentExtension?.validate(tx);
          const limits = (
            batchItem?.policy ??
            agentExtension?.policy ??
            (await generationPolicy(tx))
          ).limits;
          checkContent(
            [q.form.description, q.form.headline, q.form.copy],
            limits.imageDescriptionChars,
            '创作描述',
          );
          checkChars(q.form.instruction, limits.imageInstructionChars, '调整要求');
          checkChars(config.prompt, limits.templatePromptChars, '模板提示词');
          // Account lock is already held. Admin publishers take the same template row lock.
          await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${version.templateId}::uuid FOR SHARE`;
          const head = await tx.visualTemplate.findUniqueOrThrow({
            where: { id: version.templateId },
          });
          if (scene === 'free' && !agentExtension) {
            const current = await this.currentFreePrice(tx);
            if (
              (current?.id ?? null) !== (freePrice?.id ?? null) ||
              (q.form.freePriceVersionId !== undefined &&
                q.form.freePriceVersionId !== (freePrice?.id ?? null))
            )
              fail('自由创作价格已更新，请刷新后重新提交', 409);
          }
          if (batchItem) {
            const item = await tx.visualBatchItem.findFirst({
              where: {
                id: batchItem.id,
                batchId: batchItem.batchId,
                userId,
                creationId: null,
                error: null,
              },
              include: { batch: true },
            });
            if (
              !item ||
              item.batch.templateVersionId !== version.id ||
              item.materialId !== q.form.materialIds[0] ||
              item.batch.tablewareMaterialId !== (q.form.tablewareMaterialId ?? null)
            )
              fail('批量任务已变化', 409);
            const account = await tx.creditAccount.findUniqueOrThrow({ where: { userId } });
            if (account.creditEpoch !== item.batch.creditEpoch)
              fail('订阅已升级，请重新提交剩余图片', 409);
          }
          if (
            !batchItem &&
            (retiredVisualTemplateKeys.includes(head.key) ||
              !head.enabled ||
              head.currentVersionId !== version.id)
          )
            fail('模板已更新或停用，请刷新并重新选择', 409);
          if (creationId && q.parentId) {
            const parent = await tx.visualRevision.findFirst({
              where: { id: q.parentId, creationId, userId },
              include: { creation: true, request: true, templateVersion: true },
            });
            if (!parent || parent.creation.deletedAt) fail('基准版本不存在', 404);
            if (
              parent.creation.scene !== scene ||
              parent.templateVersion.templateId !== version.templateId
            )
              fail('基准版本与用途不匹配');
            if (parent.request.status !== 'SUCCEEDED')
              fail('此版本尚未完成，不能作为调整基准', 409);
            const base = await tx.material.findFirst({
              where: { userId, requestId: parent.requestId, source: 'AIGC', state: 'READY' },
            });
            if (!base || q.form.materialIds[0] !== base.id)
              fail('基准图片已删除或不是本轮首张参考图', 409);
            sequence = (await tx.visualRevision.count({ where: { creationId, userId } })) + 1;
          }
        },
        attach: async (tx, requestId) => {
          if (!creationId)
            await tx.visualCreation.create({
              data: {
                id: workId,
                userId,
                scene,
                title: config.name + '创作 ' + new Date().toISOString().slice(0, 10),
              },
            });
          if (creationId)
            await tx.visualCreation.update({
              where: { id: workId },
              data: { updatedAt: new Date() },
            });
          await tx.visualRevision.create({
            data: {
              id: revisionId,
              userId,
              creationId: workId,
              parentId: q.parentId,
              templateVersionId: version.id,
              requestId,
              sequence,
              encryptedForm: this.encode(revisionId, q.form),
            },
          });
          if (batchItem)
            await tx.visualBatchItem.update({
              where: { id: batchItem.id },
              data: { creationId: workId },
            });
          await agentExtension?.attach(tx, requestId);
        },
      },
    );
    // For an idempotent retry workId/revisionId may differ; resolve the committed association.
    const revision = await this.db.visualRevision.findUnique({ where: { requestId: result.id } });
    if (!revision || revision.userId !== userId)
      fail('此请求标识已用于其他生成，请勿重复使用', 409);
    const work = await this.db.visualCreation.findUniqueOrThrow({
      where: { id: revision.creationId },
    });
    if (work.deletedAt) fail('创作已删除，请重新开始创作', 404);
    return { creationId: revision.creationId, revisionId: revision.id, generation: result };
  }
  async rename(userId: string, sessionId: string, id: string, body: unknown) {
    const q = read(z.object({ title: z.string().trim().min(1).max(120) }).strict(), body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const changed = await tx.visualCreation.updateMany({
        where: { id, userId, deletedAt: null },
        data: { title: q.title },
      });
      if (!changed.count) fail('创作不存在', 404);
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.renamed',
          targetType: 'VisualCreation',
          targetId: id,
          detail: {},
        },
      });
    });
    return { message: '创作名称已保存' };
  }
  async remove(userId: string, sessionId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      // 与提交和重命名串行；删除不会取消上游任务或改变素材/积分。
      await lockAccount(tx, userId);
      const work = await tx.visualCreation.findFirst({ where: { id, userId } });
      if (!work) fail('创作不存在', 404);
      if (work.deletedAt) return;
      await tx.visualCreation.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.deleted',
          targetType: 'VisualCreation',
          targetId: id,
          detail: {},
        },
      });
    });
    return { message: '创作记录已删除' };
  }
  async savedCards(userId: string): Promise<VisualSavedCard[]> {
    const rows = await this.db.visualSavedCard.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: {
        templateVersion: { include: { template: { include: { currentVersion: true } } } },
      },
    });
    const freePrice = await this.currentFreePrice();
    return rows.map((row) => {
      const template = row.templateVersion.template;
      const form = visualSavedFormSchema.parse(
        JSON.parse(
          decryptSecret(
            row.encryptedForm,
            this.engine.env.CHANNEL_ENCRYPTION_KEY,
            'visual-saved-card:' + row.id + ':v1',
          ),
        ),
      );
      delete form.style;
      const live = template.currentVersion;
      return {
        id: row.id,
        name: row.name,
        revision: row.revision,
        createdAt: row.createdAt.toISOString(),
        available: template.enabled && !!live && !retiredVisualTemplateKeys.includes(template.key),
        form: {
          ...form,
          templateVersionId: live?.id ?? form.templateVersionId,
          freePriceVersionId: freePrice?.id ?? null,
          materialIds: [],
          instruction: '',
        },
      };
    });
  }
  async saveCard(userId: string, sessionId: string, body: unknown) {
    const q = read(
      z.object({ name: z.string().trim().max(80), form: visualSavedFormSchema }).strict(),
      body,
    );
    if (!q.name) fail('请填写卡片名称');
    if (!q.form.description.trim()) fail('请填写创作描述');
    const id = randomUUID();
    delete q.form.modelId;
    delete q.form.freePriceVersionId;
    delete q.form.tablewareMaterialId;
    const form = { ...q.form, materialIds: [], instruction: '', headline: '', copy: '' };
    const encryptedForm = encryptSecret(
      JSON.stringify(form),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'visual-saved-card:' + id + ':v1',
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      checkContent(
        [form.description, form.headline, form.copy],
        (await generationPolicy(tx)).limits.imageDescriptionChars,
        '创作描述',
      );
      const version = await tx.visualTemplateVersion.findUnique({
        where: { id: form.templateVersionId },
        include: { template: true },
      });
      if (!version || version.template.scene !== 'free' || !version.template.enabled)
        fail('请选择可用的自由创作模板', 409);
      await tx.visualSavedCard.create({
        data: { id, userId, templateVersionId: version.id, name: q.name, encryptedForm },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.card.created',
          targetType: 'VisualSavedCard',
          targetId: id,
          detail: {},
        },
      });
    });
    return this.savedCards(userId);
  }
  async updateCard(userId: string, sessionId: string, id: string, body: unknown) {
    const q = read(
      z.object({ revision: z.number().int().positive(), form: visualSavedFormSchema }).strict(),
      body,
    );
    if (!q.form.description.trim()) fail('请填写创作描述');
    delete q.form.modelId;
    delete q.form.freePriceVersionId;
    delete q.form.tablewareMaterialId;
    const form = { ...q.form, materialIds: [], instruction: '', headline: '', copy: '' };
    const encryptedForm = encryptSecret(
      JSON.stringify(form),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'visual-saved-card:' + id + ':v1',
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const row = await tx.visualSavedCard.findFirst({
        where: { id, userId },
        include: { templateVersion: true },
      });
      if (!row) fail('卡片不存在', 404);
      if (row.revision !== q.revision) fail('卡片已更新，请刷新后重试', 409);
      checkContent(
        [form.description, form.headline, form.copy],
        (await generationPolicy(tx)).limits.imageDescriptionChars,
        '创作描述',
      );
      const version = await tx.visualTemplateVersion.findUnique({
        where: { id: form.templateVersionId },
        include: { template: true },
      });
      if (
        !version ||
        version.templateId !== row.templateVersion.templateId ||
        version.template.scene !== 'free' ||
        !version.template.enabled
      )
        fail('请选择可用的自由创作模板', 409);
      await tx.visualSavedCard.update({
        where: { id: row.id },
        data: { encryptedForm, revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.card.updated',
          targetType: 'VisualSavedCard',
          targetId: id,
          detail: {},
        },
      });
    });
    return this.savedCards(userId);
  }
  async removeCard(userId: string, sessionId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const row = await tx.visualSavedCard.findFirst({ where: { id, userId } });
      if (!row) fail('卡片不存在', 404);
      await tx.visualSavedCard.delete({ where: { id: row.id } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.card.deleted',
          targetType: 'VisualSavedCard',
          targetId: id,
          detail: {},
        },
      });
    });
    return this.savedCards(userId);
  }
  async adminCreate(userId: string, sessionId: string, body: unknown) {
    const q = read(
      z
        .object({
          id: z.uuid(),
          scene: z.enum(visualPlatformScenes.map((s) => s.id)),
          config: visualConfigSchema,
        })
        .strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      const existing = await tx.visualTemplate.findUnique({ where: { id: q.id } });
      if (existing) fail('卡片已创建，请刷新列表', 409);
      if (q.config.referenceMode === 'tableware') fail('双上传仅用于更换盘子餐具卡片');
      const last = await tx.visualTemplate.findFirst({
        where: { scene: q.scene },
        orderBy: { sort: 'desc' },
      });
      checkChars(
        q.config.prompt,
        (await generationPolicy(tx)).limits.templatePromptChars,
        '模板提示词',
      );
      await tx.visualTemplate.create({
        data: {
          id: q.id,
          key: 'custom-' + q.id.replaceAll('-', ''),
          scene: q.scene,
          enabled: false,
          sort: Math.min(1000, (last?.sort ?? -1) + 1),
          draft: q.config as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.template.created',
          targetType: 'VisualTemplate',
          targetId: q.id,
          detail: { scene: q.scene },
        },
      });
    });
    return this.adminTemplates();
  }
  async adminTemplates(): Promise<AdminVisualTemplate[]> {
    const rows = await this.db.visualTemplate.findMany({
      where: { key: { notIn: retiredVisualTemplateKeys }, scene: { not: 'free' } },
      include: { currentVersion: { select: { config: true } } },
      orderBy: [{ sort: 'asc' }, { key: 'asc' }],
    });
    const cover = await this.coverSigner(rows);
    return rows.map((t) => ({
      id: t.id,
      key: t.key,
      scene: sceneSchema.parse(t.scene),
      enabled: t.enabled,
      sort: t.sort,
      revision: t.revision,
      draft: t.draft ? adminConfig(t.draft) : null,
      published: t.currentVersion ? adminConfig(t.currentVersion.config) : null,
      covers: cover(t),
      disclaimer: { enabled: t.disclaimerEnabled, text: t.disclaimerText },
    }));
  }
  async adminWrite(
    userId: string,
    sessionId: string,
    id: string,
    action: 'draft' | 'publish' | 'settings' | 'reorder' | 'disclaimer',
    body: unknown,
  ) {
    if (action === 'reorder') return this.adminReorder(userId, sessionId, id, body);
    const revision = z.number().int().positive();
    const draft =
      action === 'draft'
        ? read(z.object({ revision, config: visualConfigSchema }).strict(), body)
        : null;
    const settings =
      action === 'settings'
        ? read(
            z
              .object({ revision, enabled: z.boolean(), sort: z.number().int().min(0).max(1000) })
              .strict(),
            body,
          )
        : null;
    const disclaimer =
      action === 'disclaimer'
        ? read(
            z
              .object({
                revision,
                disclaimer: z.discriminatedUnion('enabled', [
                  z
                    .object({
                      enabled: z.literal(true),
                      text: z.string().trim().max(visualDisclaimerMaxLength),
                    })
                    .strict(),
                  z.object({ enabled: z.literal(false), text: z.string().optional() }).strict(),
                ]),
              })
              .strict(),
            body,
          )
        : null;
    const expectedRevision = (
      draft ??
      settings ??
      disclaimer ??
      read(z.object({ revision }).strict(), body)
    ).revision;
    await this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, userId, sessionId, true);
        await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${id}::uuid FOR UPDATE`;
        const head = await tx.visualTemplate.findUnique({ where: { id } });
        if (!head || head.scene === 'free' || retiredVisualTemplateKeys.includes(head.key))
          fail('模板不存在', 404);
        if (head.revision !== expectedRevision) fail('模板已变化，请刷新', 409);
        const validateGlobal = async (value: unknown) => {
          const config = visualConfigSchema.parse(value);
          if ((config.referenceMode === 'tableware') !== (head.key === 'food-plate'))
            fail('双上传仅用于更换盘子餐具卡片，其他卡片请选择普通参考图方式');
          const selected = await globalModels(tx);
          if (!selected.imageModelId) return;
          const model = (await this.engine.models(tx)).find((m) => m.id === selected.imageModelId);
          if (
            !model ||
            model.maxReferenceImages < visualReferenceMinimum(sceneSchema.parse(head.scene), config)
          )
            fail('全平台图片模型不可用或参考图上限不足，请先调整全平台配置', 409);
        };
        if (draft) {
          if ((draft.config.referenceMode === 'tableware') !== (head.key === 'food-plate'))
            fail('双上传仅用于更换盘子餐具卡片，其他卡片请选择普通参考图方式');
          checkChars(
            draft.config.prompt,
            (await generationPolicy(tx)).limits.templatePromptChars,
            '模板提示词',
          );
          await tx.visualTemplate.update({
            where: { id },
            data: { draft: draft.config as Prisma.InputJsonValue, revision: { increment: 1 } },
          });
        } else if (settings) {
          if (
            settings.enabled &&
            head.key.startsWith('custom-') &&
            (!head.currentVersionId || !head.coverBeforeKey || !head.coverAfterKey)
          )
            fail('请先上传两张示例图并发布卡片，再启用', 409);
          if (settings.enabled && head.currentVersionId) {
            const published = await tx.visualTemplateVersion.findUniqueOrThrow({
              where: { id: head.currentVersionId },
            });
            await validateGlobal(published.config);
          }
          await tx.visualTemplate.update({
            where: { id },
            data: { enabled: settings.enabled, sort: settings.sort, revision: { increment: 1 } },
          });
        } else if (disclaimer) {
          const change = disclaimer.disclaimer;
          if (change.enabled) {
            const plainText = visualDisclaimerParts(change.text)
              .map((part) => part.text)
              .join('');
            if (!plainText.trim()) fail('启用免责说明时，请填写声明正文');
            if (plainText.includes('\0')) fail('声明正文包含无效字符');
          }
          await tx.visualTemplate.update({
            where: { id },
            data: {
              disclaimerEnabled: change.enabled,
              ...(change.enabled ? { disclaimerText: change.text } : {}),
              revision: { increment: 1 },
            },
          });
        } else {
          if (!head.draft) fail('请先保存模板草稿', 409);
          if (head.key.startsWith('custom-') && (!head.coverBeforeKey || !head.coverAfterKey))
            fail('请先上传修前和修后示例图，再发布', 409);
          const config = visualConfigSchema.parse(head.draft);
          checkChars(
            config.prompt,
            (await generationPolicy(tx)).limits.templatePromptChars,
            '模板提示词',
          );
          await validateGlobal(config);

          const last = await tx.visualTemplateVersion.findFirst({
            where: { templateId: id },
            orderBy: { version: 'desc' },
          });
          const v = await tx.visualTemplateVersion.create({
            data: {
              templateId: id,
              version: (last?.version ?? 0) + 1,
              config: config as unknown as Prisma.InputJsonValue,
            },
          });
          await tx.visualTemplate.update({
            where: { id },
            data: { currentVersionId: v.id, draft: Prisma.DbNull, revision: { increment: 1 } },
          });
        }
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'visual.template.' + action,
            targetType: 'VisualTemplate',
            targetId: id,
            detail: {
              revision: expectedRevision,
              ...(disclaimer ? { enabled: disclaimer.disclaimer.enabled } : {}),
            },
          },
        });
      },
      { timeout: 10000 },
    );
    return this.adminTemplates();
  }
  private async adminReorder(userId: string, sessionId: string, id: string, body: unknown) {
    const q = read(
      z
        .object({
          revision: z.number().int().positive(),
          targetId: z.uuid(),
          targetRevision: z.number().int().positive(),
        })
        .strict(),
      body,
    );
    await this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, userId, sessionId, true);
        const head = await tx.visualTemplate.findUnique({ where: { id } });
        if (!head || head.scene === 'free' || retiredVisualTemplateKeys.includes(head.key))
          fail('模板不存在', 404);
        // 整个场景按固定顺序加锁，一次提交完成排序，避免两次 PATCH 只成功一半。
        await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE scene=${head.scene} ORDER BY id FOR UPDATE`;
        const rows = await tx.visualTemplate.findMany({
          where: { scene: head.scene, key: { notIn: retiredVisualTemplateKeys } },
          include: { currentVersion: { select: { config: true } } },
          orderBy: [{ sort: 'asc' }, { key: 'asc' }],
        });
        const from = rows.findIndex((t) => t.id === id),
          to = rows.findIndex((t) => t.id === q.targetId);
        if (from < 0 || to < 0 || from === to) fail('请选择同一板块的相邻卡片');
        if (rows[from]!.revision !== q.revision || rows[to]!.revision !== q.targetRevision)
          fail('模板已变化，请刷新', 409);
        const category = (t: (typeof rows)[number]) =>
          visualCategoryName(
            sceneSchema.parse(t.scene),
            visualConfigSchema.parse(t.currentVersion?.config ?? t.draft).category,
          );
        const group = category(rows[from]!);
        if (
          category(rows[to]!) !== group ||
          rows.slice(Math.min(from, to) + 1, Math.max(from, to)).some((t) => category(t) === group)
        )
          fail('请选择同一板块的相邻卡片', 409);
        [rows[from], rows[to]] = [rows[to]!, rows[from]!];
        for (const [sort, row] of rows.entries()) {
          if (row.sort !== sort)
            await tx.visualTemplate.update({
              where: { id: row.id },
              data: { sort, revision: { increment: 1 } },
            });
        }
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'visual.template.reorder',
            targetType: 'VisualTemplate',
            targetId: id,
            detail: { targetId: q.targetId },
          },
        });
      },
      { timeout: 10000 },
    );
    return this.adminTemplates();
  }
  /** 换卡面图：即时生效，不进版本序列，也不碰草稿。没有 bytes 就是清掉、回落到仓库内置图。 */
  async adminCover(
    userId: string,
    sessionId: string,
    id: string,
    slot: VisualCoverSlot,
    body: unknown,
    bytes?: Buffer,
  ) {
    // multipart 的文本字段是字符串，所以这里按数字强制转换后再校验。
    const q = read(z.object({ revision: z.coerce.number().int().positive() }).strict(), body);
    const head = await this.db.visualTemplate.findUnique({ where: { id } });
    if (!head || head.scene === 'free' || retiredVisualTemplateKeys.includes(head.key))
      fail('模板不存在', 404);
    if (head.revision !== q.revision) fail('模板已变化，请刷新', 409);
    const store = this.engine.storage.local;
    const cover = bytes ? await prepareCardCover(bytes) : null;
    const key = cover ? coverKey(head.key, slot) : null;
    if (cover && key) await store.put(key, cover.bytes, cover.contentType);
    let previous: string | null = null;
    try {
      await this.db.$transaction(
        async (tx) => {
          await this.engine.authorize(tx, userId, sessionId, true);
          await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${id}::uuid FOR UPDATE`;
          const row = await tx.visualTemplate.findUniqueOrThrow({ where: { id } });
          if (row.revision !== q.revision) fail('模板已变化，请刷新', 409);
          if (!cover && row.key.startsWith('custom-') && row.enabled && row.currentVersionId)
            fail('启用中的卡片须保留修前和修后图，请先停用再清除', 409);
          previous = slot === 'before' ? row.coverBeforeKey : row.coverAfterKey;
          await tx.visualTemplate.update({
            where: { id },
            data:
              slot === 'before'
                ? { coverBeforeKey: key, revision: { increment: 1 } }
                : { coverAfterKey: key, revision: { increment: 1 } },
          });
          await tx.auditLog.create({
            data: {
              actorId: userId,
              action: 'visual.template.cover',
              targetType: 'VisualTemplate',
              targetId: id,
              detail: { slot, cleared: !cover, sha256: cover?.sha256 ?? null },
            },
          });
        },
        { timeout: 10000 },
      );
    } catch (error) {
      if (key) await store.delete(key).catch(() => undefined);
      throw error;
    }
    // 指针已提交后再删旧图；清理失败不把已成功的配置更新伪装成失败。
    if (previous) await store.delete(previous).catch(() => undefined);
    return this.adminTemplates();
  }
  preview(body: unknown) {
    const q = read(z.object({ scene: sceneSchema, config: visualConfigSchema }).strict(), body);
    return {
      prompt: compileVisualPrompt(
        q.scene,
        q.config,
        {
          templateVersionId: '',
          modelId: '',
          description: '示例创作要求',
          headline: '',
          copy: '',
          size: 'auto',
          materialIds: [],
          instruction: '',
        },
        false,
      ),
    };
  }
}

function adminConfig(value: unknown) {
  const config = visualConfigSchema.parse(value);
  delete config.styles;
  delete config.defaultStyle;
  return config;
}
