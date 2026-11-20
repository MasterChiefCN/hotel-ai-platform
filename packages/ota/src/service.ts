import { generationPolicy, checkChars, checkContent } from '../../generation/src/limits';
import { clipContent } from '../../contracts/src/generation-limits';
import { createHash, randomUUID } from 'node:crypto';
import {
  Prisma,
  type OtaTemplate,
  type OtaTemplateVersion,
  type OtaRule,
  type OtaRuleVersion,
} from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine, type GenerationExtension } from '../../generation/src/engine';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount, requireActiveSubscription } from '../../billing/src/credits';
import { encryptSecret, decryptSecret } from '../../security/src';
import { prepareUpload } from '../../materials/src/images';
import { creditsString } from '../../contracts/src/credits';
import {
  otaConfigSchema,
  otaFormSchema,
  otaOutputSchema,
  otaSceneSchema,
  otaPlatformSchema,
  otaRuleConfigSchema,
  readOtaRuleConfig,
  listingMaterialIds,
  listingSchema,
  listingOptimizationFieldSchema,
  listingOptimizationForm,
  applyListingOptimization,
  type OtaCatalog,
  type OtaCreation,
  type OtaRevision,
  type OtaPage,
  type OtaTemplate as TemplateView,
  type OtaForm,
  type OtaRuleView,
  type PublishedOtaRule,
  type AdminOtaTemplate,
} from '../../contracts/src/ota';
import { compileOtaPrompt, parseOtaOutput } from './prompts';

export function otaFail(message: string, status = 400): never {
  throw new BillingError(status, message);
}
export function readOta<T>(schema: z.ZodType<T>, body: unknown): T {
  const q = schema.safeParse(body);
  if (!q.success)
    otaFail(
      q.error.issues
        .map((i) => i.message)
        .join('；')
        .slice(0, 300),
    );
  return q.data;
}
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const snapshotSchema = z.object({
  form: otaFormSchema,
  output: z.preprocess((value) => {
    // 历史人工版本保留内容；移除已停用的标签，不推断新的申诉结论。
    if (
      value &&
      typeof value === 'object' &&
      'appealStatus' in value &&
      value.appealStatus === '待核实'
    )
      return { ...value, appealStatus: undefined };
    return value;
  }, otaOutputSchema.nullable()),
  instruction: z.string(),
  fingerprint: z.string(),
  field: listingOptimizationFieldSchema.nullable().default(null),
});
const submitSchema = z
  .object({
    idempotencyKey: z.uuid(),
    form: otaFormSchema,
    parentId: z.uuid().optional(),
    instruction: z.string().trim().default(''),
    mode: z.enum(['analyze', 'draft', 'field']).default('analyze'),
    field: listingOptimizationFieldSchema.optional(),
  })
  .strict();
export const OTA_RENDER_RESERVE = 20000000n + 262144n;
function templateView(t: OtaTemplate, v: OtaTemplateVersion): TemplateView {
  const { prompt: _prompt, ...config } = otaConfigSchema.parse(v.config);
  void _prompt;
  return {
    id: t.id,
    scene: otaSceneSchema.parse(t.scene),
    versionId: v.id,
    version: v.version,
    config: { ...config, defaultModelId: null },
  };
}
export function ruleView(t: OtaRule, v: OtaRuleVersion): PublishedOtaRule {
  return {
    id: t.id,
    versionId: v.id,
    version: v.version,
    platform: otaPlatformSchema.parse(t.platform),
    kind: t.kind,
    config: readOtaRuleConfig(v.config),
  };
}
function ruleApplicable(rule: PublishedOtaRule) {
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  return (
    (!rule.config.effectiveFrom || rule.config.effectiveFrom <= date) &&
    (!rule.config.effectiveUntil || rule.config.effectiveUntil >= date)
  );
}

export class Ota {
  constructor(readonly engine: GenerationEngine) {}
  get db() {
    return this.engine.db;
  }
  encode(id: string, value: unknown) {
    return encryptSecret(
      JSON.stringify(value),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'ota:' + id + ':v1',
    );
  }
  decode(id: string, value: string): unknown {
    return JSON.parse(
      decryptSecret(value, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'ota:' + id + ':v1'),
    );
  }
  async rules(): Promise<PublishedOtaRule[]> {
    const rows = await this.db.otaRule.findMany({
      where: { enabled: true, deletedAt: null, currentVersionId: { not: null } },
      include: { currentVersion: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((t) => ruleView(t, t.currentVersion!)).filter(ruleApplicable);
  }
  async catalog(): Promise<OtaCatalog> {
    const [templates, generation] = await Promise.all([
      this.db.otaTemplate.findMany({
        where: {
          enabled: true,
          currentVersionId: { not: null },
          scene: { in: otaSceneSchema.options },
        },
        include: { currentVersion: true },
        orderBy: { scene: 'asc' },
      }),
      this.engine.capabilities('text'),
    ]);
    return {
      templates: templates.map((t) => templateView(t, t.currentVersion!)),
      generation,
    };
  }
  async detail(userId: string, id: string): Promise<OtaCreation> {
    const work = await this.db.otaCreation.findFirst({
      where: { id, userId, deletedAt: null, scene: { in: otaSceneSchema.options } },
      include: { revisions: { orderBy: { sequence: 'asc' } } },
    });
    if (!work) otaFail('运营记录不存在', 404);
    return {
      id: work.id,
      scene: otaSceneSchema.parse(work.scene),
      title: work.title,
      updatedAt: work.updatedAt.toISOString(),
      revisions: await Promise.all(work.revisions.map((r) => this.revision(userId, r.id))),
    };
  }
  async revision(userId: string, id: string, includeDeleted = false): Promise<OtaRevision> {
    const row = await this.db.otaRevision.findFirst({
      where: {
        id,
        userId,
        creation: {
          scene: { in: otaSceneSchema.options },
          ...(!includeDeleted ? { deletedAt: null } : {}),
        },
      },
      include: {
        creation: true,
        templateVersion: { include: { template: true } },
        rules: { include: { version: { include: { rule: true } } } },
        renders: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!row) otaFail('运营版本不存在', 404);
    const snap = snapshotSchema.parse(this.decode(row.id, row.encryptedSnapshot));
    const generation = row.requestId ? await this.engine.view(row.requestId, userId) : null,
      rawText = generation?.text ?? '';
    const rules = row.rules.map((r) => ruleView(r.version.rule, r.version));
    let output =
      snap.output ??
      (generation?.status === 'SUCCEEDED'
        ? parseOtaOutput(
            rawText,
            otaSceneSchema.parse(row.creation.scene),
            snap.form,
            rules,
            snap.field,
          )
        : null);
    if (output?.listing && snap.field && snap.form.listing) {
      output = {
        ...output,
        listing: applyListingOptimization(snap.form.listing, output.listing, snap.field),
      };
    }
    return {
      id: row.id,
      sequence: row.sequence,
      parentId: row.parentId,
      source: row.source,
      form: snap.form,
      output,
      rawText,
      formatError: generation?.status === 'SUCCEEDED' && !output,
      instruction: snap.instruction,
      field: snap.field,
      template: templateView(row.templateVersion.template, row.templateVersion),
      generation,
      renders: row.renders.map((r) => ({
        id: r.id,
        status: r.status,
        format: r.format as 'jpg' | 'png',
        materialId: r.materialId,
        errorCode: r.errorCode,
        createdAt: r.createdAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }
  async list(userId: string, query: unknown): Promise<OtaPage> {
    const q = readOta(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          scene: otaSceneSchema.optional(),
          search: z.string().trim().max(100).optional(),
        })
        .strict(),
      query,
    );
    const searchFilter = q.search
      ? { title: { contains: q.search, mode: 'insensitive' as const } }
      : {};
    const baseWhere = {
      userId,
      deletedAt: null,
      scene: { in: otaSceneSchema.options },
      ...searchFilter,
    };
    const where = { ...baseWhere, ...(q.scene ? { scene: q.scene } : {}) };
    const [rows, total, review, incident, listing] = await Promise.all([
      this.db.otaCreation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * 12,
        take: 12,
        include: { _count: { select: { revisions: true } } },
      }),
      this.db.otaCreation.count({ where }),
      this.db.otaCreation.count({ where: { ...baseWhere, scene: 'review' } }),
      this.db.otaCreation.count({ where: { ...baseWhere, scene: 'incident' } }),
      this.db.otaCreation.count({ where: { ...baseWhere, scene: 'listing' } }),
    ]);
    return {
      page: q.page,
      total,
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        scene: otaSceneSchema.parse(r.scene),
        updatedAt: r.updatedAt.toISOString(),
        versionCount: r._count.revisions,
      })),
      sceneCounts: { review, incident, listing },
      totalAll: review + incident + listing,
    };
  }
  private validateForm(scene: string, form: OtaForm) {
    if (scene === 'review' && !form.materialIds.length) otaFail('请上传或选择差评截图');
    if (scene === 'incident' && (!['ctrip', 'meituan'].includes(form.platform) || !form.context))
      otaFail('请填写事件经过并选择携程或美团');
    if (scene === 'listing' && !form.listing) otaFail('请填写详情页内容');
    if (scene !== 'listing' && form.listing) otaFail('表单用途不匹配');
    if (
      scene === 'listing' &&
      form.materialIds.some((id) => !listingMaterialIds(form.listing!).includes(id))
    )
      otaFail('AI参考图必须来自本次详情页');
  }
  async submit(
    userId: string,
    sessionId: string,
    body: unknown,
    creationId?: string,
    extension?: Pick<GenerationExtension, 'validate' | 'attach' | 'policy' | 'modelId'>,
  ) {
    const q = readOta(submitSchema, body);
    const legacyForm = { ...q.form };
    delete q.form.modelId;
    const v = await this.db.otaTemplateVersion.findUnique({
      where: { id: q.form.templateVersionId },
      include: { template: true },
    });
    if (!v || !otaSceneSchema.safeParse(v.template.scene).success) otaFail('OTA模板不存在', 404);
    const scene = otaSceneSchema.parse(v.template.scene),
      config = otaConfigSchema.parse(v.config);
    this.validateForm(scene, q.form);
    if (
      (q.mode === 'draft' && scene !== 'listing') ||
      (q.mode === 'field' && (scene !== 'listing' || !q.field)) ||
      (q.mode !== 'field' && q.field)
    )
      otaFail('操作用途不匹配');
    if (
      q.mode === 'field' &&
      q.field !== 'title' &&
      q.field !== 'description' &&
      !q.form.listing?.sections.some((section) => section.type === q.field)
    )
      otaFail('请选择已启用的优化板块');
    if (q.form.listing && !config.styles.includes(q.form.listing.style))
      otaFail('此模板未开放所选风格');
    if (!!creationId !== !!q.parentId) otaFail('请选择同一记录的基准版本');
    const parent = q.parentId ? await this.revision(userId, q.parentId) : null;
    if (
      parent &&
      (parent.template.id !== v.templateId ||
        ['PENDING', 'RUNNING', 'UNKNOWN'].includes(parent.generation?.status ?? ''))
    )
      otaFail('基准版本用途不匹配或尚未完成', 409);
    const id = creationId ?? randomUUID(),
      rid = randomUUID(),
      fingerprint = hash({ creationId: creationId ?? null, ...q });
    const legacyFingerprint = hash({ creationId: creationId ?? null, ...q, form: legacyForm });
    const allIds = [
      ...new Set([
        ...q.form.materialIds,
        ...(q.form.listing ? listingMaterialIds(q.form.listing) : []),
      ]),
    ];
    const relevant = (await this.rules()).filter(
      (r) =>
        r.platform === q.form.platform &&
        r.kind === (scene === 'review' ? 'APPEAL' : scene === 'incident' ? 'INCIDENT' : 'NONE'),
    );
    const validate = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "OtaTemplate" WHERE id=${v.templateId}::uuid FOR SHARE`;
      const head = await tx.otaTemplate.findUniqueOrThrow({ where: { id: v.templateId } });
      if (!head.enabled || head.currentVersionId !== v.id)
        otaFail('模板已更新或停用，请刷新后重试', 409);
      if (
        creationId &&
        !(await tx.otaRevision.count({
          where: { id: q.parentId, creationId, userId, creation: { deletedAt: null } },
        }))
      )
        otaFail('基准版本不存在', 404);
      if (relevant.length) {
        for (const rule of [...relevant].sort((a, b) => a.id.localeCompare(b.id))) {
          await tx.$queryRaw`SELECT id FROM "OtaRule" WHERE id=${rule.id}::uuid FOR SHARE`;
          const current = await tx.otaRule.findUniqueOrThrow({ where: { id: rule.id } });
          if (
            current.deletedAt ||
            !current.enabled ||
            current.currentVersionId !== rule.versionId ||
            !ruleApplicable(rule)
          )
            otaFail('平台规则已变化，请重新提交', 409);
        }
      }
      await this.engine.materials.lock(tx, userId);
      await this.engine.materials.check(tx, userId, allIds);
    };
    const attach = async (tx: Prisma.TransactionClient, requestId?: string) => {
      const sequence = creationId
        ? (await tx.otaRevision.count({ where: { creationId, userId } })) + 1
        : 1;
      if (!creationId)
        await tx.otaCreation.create({
          data: {
            id,
            userId,
            scene,
            title: config.name + ' ' + new Date().toISOString().slice(0, 10),
          },
        });
      else await tx.otaCreation.update({ where: { id }, data: { updatedAt: new Date() } });
      await tx.otaRevision.create({
        data: {
          id: rid,
          userId,
          creationId: id,
          parentId: q.parentId,
          templateVersionId: v.id,
          platform: q.form.platform,
          sequence,
          source: requestId ? 'AI' : 'DRAFT',
          requestId,
          idempotencyKey: q.idempotencyKey,
          encryptedSnapshot: this.encode(rid, {
            form: q.form,
            output: null,
            instruction: q.instruction,
            fingerprint,
            field: q.mode === 'field' ? q.field : null,
          }),
        },
      });
      if (relevant.length)
        await tx.otaRevisionRule.createMany({
          data: relevant.map((r) => ({ revisionId: rid, ruleVersionId: r.versionId })),
        });
    };
    if (q.mode === 'draft') {
      readOta(listingSchema, q.form.listing);
      const result = await this.db.$transaction(async (tx) => {
        await this.engine.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        const old = await tx.otaRevision.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
          include: { creation: true },
        });
        if (old) {
          if (old.creation.deletedAt) otaFail('记录已删除', 404);
          if (
            ![fingerprint, legacyFingerprint].includes(
              snapshotSchema.parse(this.decode(old.id, old.encryptedSnapshot)).fingerprint,
            )
          )
            otaFail('同一请求标识的参数不同', 409);
          return old;
        }
        await requireActiveSubscription(tx, userId);
        await validate(tx);
        await attach(tx);
        return tx.otaRevision.findUniqueOrThrow({ where: { id: rid } });
      });
      return { creationId: result.creationId, revisionId: result.id, generation: null };
    }

    const prompt = compileOtaPrompt(
      scene,
      config,
      q.form,
      relevant,
      q.instruction,
      parent
        ? clipContent(
            JSON.stringify(parent.output ?? parent.rawText),
            (extension?.policy ?? (await generationPolicy(this.db))).limits.contextSnippetChars,
          )
        : '',
      q.mode === 'field' ? q.field : null,
    );
    const generation = await this.engine.create(
      userId,
      sessionId,
      {
        kind: 'text',
        modelId: legacyForm.modelId,
        prompt,
        materialIds: listingOptimizationForm(q.form, q.mode === 'field' ? q.field : null)
          .materialIds,
        size: 'auto',
        quality: 'auto',
        maxOutputTokens: 4096,
        idempotencyKey: q.idempotencyKey,
      },
      false,
      {
        kind: 'text',
        fingerprint: 'ota:' + fingerprint,
        policy: extension?.policy,
        modelId: extension?.modelId,
        legacyFingerprint: 'ota:' + legacyFingerprint,
        validate: async (tx) => {
          await extension?.validate(tx);
          await validate(tx);
          const limits = (extension?.policy ?? (await generationPolicy(tx))).limits;
          checkContent([q.form.context, q.instruction], limits.textInputChars);
          checkChars(config.prompt, limits.templatePromptChars, '模板提示词');
        },
        attach: async (tx, requestId) => {
          if (await tx.otaRevision.count({ where: { userId, idempotencyKey: q.idempotencyKey } }))
            otaFail('请求标识已用于其他操作', 409);
          await attach(tx, requestId);
          await extension?.attach(tx, requestId);
        },
      },
    );
    const result = await this.db.otaRevision.findUnique({
      where: { requestId: generation.id },
      include: { creation: true },
    });
    if (!result || result.userId !== userId) otaFail('请求标识已用于其他生成', 409);
    if (result.creation.deletedAt) otaFail('记录已删除', 404);
    return { creationId: result.creationId, revisionId: result.id, generation };
  }
  async edit(userId: string, sessionId: string, creationId: string, body: unknown) {
    const q = readOta(
        z
          .object({
            parentId: z.uuid(),
            idempotencyKey: z.uuid(),
            form: otaFormSchema.optional(),
            output: otaOutputSchema.nullable(),
          })
          .strict(),
        body,
      ),
      fingerprint = hash(q);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const old = await tx.otaRevision.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
        include: { creation: true },
      });
      if (old) {
        if (
          old.creation.deletedAt ||
          old.creationId !== creationId ||
          !otaSceneSchema.safeParse(old.creation.scene).success
        )
          otaFail('记录不存在', 404);
        if (
          old.source !== 'EDIT' ||
          snapshotSchema.parse(this.decode(old.id, old.encryptedSnapshot)).fingerprint !==
            fingerprint
        )
          otaFail('同一请求标识的参数不同', 409);
        return;
      }
      const p = await tx.otaRevision.findFirst({
        where: { id: q.parentId, creationId, userId, creation: { deletedAt: null } },
        include: { creation: true, request: true, rules: true },
      });
      if (!p || !otaSceneSchema.safeParse(p.creation.scene).success) otaFail('基准版本不存在', 404);
      if (p.request && p.request.status !== 'SUCCEEDED') otaFail('此版本尚未完成', 409);
      const snap = snapshotSchema.parse(this.decode(p.id, p.encryptedSnapshot)),
        form = q.form ?? snap.form;
      if (form.templateVersionId !== p.templateVersionId || form.platform !== p.platform)
        otaFail('人工编辑不能更换原模板或平台');
      if (
        p.creation.scene !== 'listing' &&
        q.form &&
        JSON.stringify(q.form) !== JSON.stringify(snap.form)
      )
        otaFail('此工具只支持编辑结果');
      this.validateForm(p.creation.scene, form);
      if (p.creation.scene === 'listing') readOta(listingSchema, form.listing);
      if (p.creation.scene === 'review' && !q.output?.appealStatus) otaFail('请选择申诉建议');
      if (
        p.creation.scene === 'listing' &&
        q.output?.listing &&
        JSON.stringify(q.output.listing) !== JSON.stringify(form.listing)
      )
        otaFail('确认文案与当前详情页表单不一致');
      if (p.creation.scene === 'listing') {
        await this.engine.materials.lock(tx, userId);
        await this.engine.materials.check(tx, userId, listingMaterialIds(form.listing!));
      }
      const id = randomUUID();
      await tx.otaRevision.create({
        data: {
          id,
          userId,
          creationId,
          parentId: p.id,
          templateVersionId: p.templateVersionId,
          platform: p.platform,
          idempotencyKey: q.idempotencyKey,
          sequence: (await tx.otaRevision.count({ where: { creationId, userId } })) + 1,
          source: 'EDIT',
          encryptedSnapshot: this.encode(id, {
            form,
            output: q.output,
            instruction: '',
            fingerprint,
            field: null,
          }),
        },
      });
      if (p.rules.length)
        await tx.otaRevisionRule.createMany({
          data: p.rules.map((r) => ({ revisionId: id, ruleVersionId: r.ruleVersionId })),
        });
      await tx.otaCreation.update({ where: { id: creationId }, data: { updatedAt: new Date() } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'ota.edited',
          targetType: 'OtaCreation',
          targetId: creationId,
          detail: {},
        },
      });
    });
    return this.detail(userId, creationId);
  }
  async change(userId: string, sessionId: string, id: string, body?: unknown) {
    const q =
      body === undefined
        ? null
        : readOta(z.object({ title: z.string().trim().min(1).max(120) }).strict(), body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const w = await tx.otaCreation.findFirst({
        where: { id, userId, scene: { in: otaSceneSchema.options } },
      });
      if (!w || (q && w.deletedAt)) otaFail('运营记录不存在', 404);
      if (w.deletedAt) return;
      await tx.otaCreation.update({
        where: { id },
        data: q ? { title: q.title } : { deletedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: q ? 'ota.renamed' : 'ota.deleted',
          targetType: 'OtaCreation',
          targetId: id,
          detail: {},
        },
      });
    });
    return { message: q ? '名称已保存' : '运营记录已删除' };
  }
  async render(
    userId: string,
    sessionId: string,
    revisionId: string,
    body: unknown,
    extension?: {
      validate(tx: Prisma.TransactionClient): Promise<void>;
      attach(tx: Prisma.TransactionClient, renderId: string): Promise<void>;
    },
  ) {
    const q = readOta(
        z.object({ idempotencyKey: z.uuid(), format: z.enum(['jpg', 'png']) }).strict(),
        body,
      ),
      revision = await this.revision(userId, revisionId);
    const content = revision.output?.listing ?? revision.form.listing;
    if (
      revision.template.scene !== 'listing' ||
      !content ||
      (revision.generation && revision.generation.status !== 'SUCCEEDED')
    )
      otaFail('此详情页尚未完成', 409);
    if (revision.formatError) otaFail('AI结果未能正确排版，请先人工保存有效的详情页文字', 409);
    if (!listingSchema.safeParse(content).success) otaFail('请填齐详情页标题后再生成排版', 409);
    return this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      await extension?.validate(tx);
      const own = await tx.otaRevision.count({
        where: { id: revisionId, userId, creation: { deletedAt: null } },
      });
      if (!own) otaFail('运营版本不存在', 404);
      const byKey = await tx.otaRender.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
      });
      if (byKey) {
        if (byKey.revisionId !== revisionId || byKey.format !== q.format)
          otaFail('同一请求标识的参数不同', 409);
        await extension?.attach(tx, byKey.id);
        return this.renderResult(byKey);
      }
      const existing = await tx.otaRender.findFirst({
        where: {
          revisionId,
          format: q.format,
          OR: [
            { status: { in: ['PENDING', 'RUNNING'] } },
            { status: 'SUCCEEDED', material: { state: 'READY' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        await extension?.attach(tx, existing.id);
        return this.renderResult(existing);
      }
      await requireActiveSubscription(tx, userId);
      if (
        (await tx.otaRender.count({ where: { userId, status: { in: ['PENDING', 'RUNNING'] } } })) >=
        2
      )
        otaFail('最多同时处理两个排版任务', 429);
      await this.engine.materials.lock(tx, userId);
      const ids = listingMaterialIds(content);
      await this.engine.materials.check(tx, userId, ids);
      const id = randomUUID();
      await this.engine.materials.reserve(tx, userId, 'ota-render:' + id, OTA_RENDER_RESERVE);
      const task = await tx.otaRender.create({
        data: { id, userId, revisionId, format: q.format, idempotencyKey: q.idempotencyKey },
      });
      if (ids.length)
        await tx.otaRenderInput.createMany({
          data: ids.map((materialId) => ({ renderId: id, userId, materialId })),
        });
      await extension?.attach(tx, id);
      return this.renderResult(task);
    });
  }
  renderResult(task: {
    id: string;
    status: string;
    format: string;
    materialId: string | null;
    errorCode: string | null;
    createdAt: Date;
  }) {
    return {
      id: task.id,
      status: task.status,
      format: task.format as 'jpg' | 'png',
      materialId: task.materialId,
      errorCode: task.errorCode,
      createdAt: task.createdAt.toISOString(),
    };
  }
  async renderStatus(userId: string, id: string) {
    const task = await this.db.otaRender.findFirst({
      where: { id, userId, revision: { creation: { deletedAt: null } } },
    });
    if (!task) otaFail('排版任务不存在', 404);
    return this.renderResult(task);
  }
  async adminTemplates(): Promise<AdminOtaTemplate[]> {
    const rows = await this.db.otaTemplate.findMany({
      where: { scene: { in: otaSceneSchema.options } },
      include: { versions: { orderBy: { version: 'desc' } } },
      orderBy: { scene: 'asc' },
    });
    return rows.map((t) => ({
      id: t.id,
      scene: otaSceneSchema.parse(t.scene),
      enabled: t.enabled,
      revision: t.revision,
      draft: t.draft ? otaConfigSchema.parse(t.draft) : null,
      versions: t.versions.map((v) => ({
        id: v.id,
        version: v.version,
        config: otaConfigSchema.parse(v.config),
        createdAt: v.createdAt.toISOString(),
      })),
    }));
  }
  async templateWrite(
    userId: string,
    sessionId: string,
    id: string,
    action: 'draft' | 'publish' | 'settings',
    body: unknown,
  ) {
    const q = readOta(
      z
        .object({
          revision: z.number().int().positive(),
          config: otaConfigSchema.optional(),
          enabled: z.boolean().optional(),
        })
        .strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await tx.$queryRaw`SELECT id FROM "OtaTemplate" WHERE id=${id}::uuid FOR UPDATE`;
      const t = await tx.otaTemplate.findUnique({ where: { id } });
      if (!t || !otaSceneSchema.safeParse(t.scene).success) otaFail('模板不存在', 404);
      if (t.revision !== q.revision) otaFail('配置已变化，请刷新', 409);
      if (action === 'draft') {
        if (!q.config) otaFail('请填写模板配置');
        checkChars(
          q.config.prompt,
          (await generationPolicy(tx)).limits.templatePromptChars,
          '模板提示词',
        );
        await tx.otaTemplate.update({
          where: { id },
          data: { draft: q.config as Prisma.InputJsonValue, revision: { increment: 1 } },
        });
      } else if (action === 'settings') {
        if (q.enabled === undefined) otaFail('缺少启用状态');
        await tx.otaTemplate.update({
          where: { id },
          data: { enabled: q.enabled, revision: { increment: 1 } },
        });
      } else {
        const config = readOta(otaConfigSchema, t.draft);
        checkChars(
          config.prompt,
          (await generationPolicy(tx)).limits.templatePromptChars,
          '模板提示词',
        );

        const last = await tx.otaTemplateVersion.findFirst({
          where: { templateId: id },
          orderBy: { version: 'desc' },
        });
        const v = await tx.otaTemplateVersion.create({
          data: {
            templateId: id,
            version: (last?.version ?? 0) + 1,
            config: config as Prisma.InputJsonValue,
          },
        });
        await tx.otaTemplate.update({
          where: { id },
          data: { currentVersionId: v.id, draft: Prisma.DbNull, revision: { increment: 1 } },
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'ota.template.' + action,
          targetType: 'OtaTemplate',
          targetId: id,
          detail: { revision: q.revision },
        },
      });
    });
    return this.adminTemplates();
  }
  async adminRules(): Promise<OtaRuleView[]> {
    const rows = await this.db.otaRule.findMany({
      where: { deletedAt: null },
      include: { currentVersion: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((t) => ({
      id: t.id,
      platform: otaPlatformSchema.parse(t.platform),
      kind: t.kind as OtaRuleView['kind'],
      enabled: t.enabled,
      revision: t.revision,
      draft: t.draft ? readOtaRuleConfig(t.draft) : null,
      currentVersionId: t.currentVersionId,
      published: t.currentVersion ? readOtaRuleConfig(t.currentVersion.config) : null,
    }));
  }
  async ruleWrite(
    userId: string,
    sessionId: string,
    id: string | null,
    action: 'draft' | 'publish' | 'withdraw',
    body: unknown,
  ) {
    const q = readOta(
      z
        .object({
          revision: z.number().int().nonnegative(),
          key: z
            .string()
            .regex(/^[a-z0-9-]{1,60}$/)
            .optional(),
          platform: otaPlatformSchema.optional(),
          kind: z.enum(['NEWS', 'APPEAL', 'INCIDENT']).optional(),
          config: otaRuleConfigSchema.optional(),
        })
        .strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      let t: OtaRule;
      if (!id) {
        if (!q.key || !q.platform || !q.kind || q.revision !== 0 || !q.config || action !== 'draft')
          otaFail('请填写规则标识、平台和内容');
        if (q.kind === 'NEWS') otaFail('平台资讯请在OTA平台信息中添加');
        if (await tx.otaRule.count({ where: { key: q.key } })) otaFail('规则标识已存在', 409);
        t = await tx.otaRule.create({
          data: {
            id: randomUUID(),
            key: q.key,
            platform: q.platform,
            kind: q.kind,
            draft: q.config as Prisma.InputJsonValue,
          },
        });
      } else {
        await tx.$queryRaw`SELECT id FROM "OtaRule" WHERE id=${id}::uuid FOR UPDATE`;
        const old = await tx.otaRule.findUnique({ where: { id } });
        if (!old || old.deletedAt) otaFail('规则不存在', 404);
        t = old;
        if (t.revision !== q.revision) otaFail('规则已变化，请刷新', 409);
        if (action === 'draft') {
          if (!q.config) otaFail('请填写规则内容');
          await tx.otaRule.update({
            where: { id },
            data: { draft: q.config as Prisma.InputJsonValue, revision: { increment: 1 } },
          });
        } else if (action === 'withdraw')
          await tx.otaRule.update({
            where: { id },
            data: { enabled: false, revision: { increment: 1 } },
          });
        else {
          if (t.kind === 'NEWS') otaFail('请将历史资讯整理为OTA平台信息草稿后发布');
          if (!t.draft) otaFail('请先保存规则草稿');
          const config = readOtaRuleConfig(t.draft);
          if (
            (!config.sourceUrl && !config.assetIds.length) ||
            !config.publishedDate ||
            !config.effectiveFrom
          )
            otaFail('发布前请核验来源，并填写发布日期和生效日期');
          if (t.kind === 'INCIDENT' && !config.categories.length) otaFail('请填写审核后的报备分类');
          if (
            config.assetIds.length &&
            (await tx.otaRuleAsset.count({
              where: { id: { in: config.assetIds }, state: 'READY' },
            })) !== config.assetIds.length
          )
            otaFail('规则截图不存在或尚未上传完成');
          if (
            await tx.otaRule.count({
              where: { platform: t.platform, kind: t.kind, enabled: true, id: { not: t.id } },
            })
          )
            otaFail('该平台已有启用的同类业务规则，请先撤回旧规则', 409);
          const last = await tx.otaRuleVersion.findFirst({
            where: { ruleId: id },
            orderBy: { version: 'desc' },
          });
          const v = await tx.otaRuleVersion.create({
            data: {
              ruleId: id,
              version: (last?.version ?? 0) + 1,
              config: config as Prisma.InputJsonValue,
            },
          });
          if (config.assetIds.length)
            await tx.otaRuleVersionAsset.createMany({
              data: config.assetIds.map((assetId) => ({ versionId: v.id, assetId })),
            });
          await tx.otaRule.update({
            where: { id },
            data: {
              currentVersionId: v.id,
              draft: Prisma.DbNull,
              enabled: true,
              revision: { increment: 1 },
            },
          });
        }
      }
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'ota.rule.' + action,
          targetType: 'OtaRule',
          targetId: t.id,
          detail: { revision: q.revision },
        },
      });
    });
    return this.adminRules();
  }
  async deleteRule(userId: string, sessionId: string, id: string, body: unknown) {
    const q = readOta(z.object({ revision: z.number().int().positive() }).strict(), body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await tx.$queryRaw`SELECT id FROM "OtaRule" WHERE id=${id}::uuid FOR UPDATE`;
      const rule = await tx.otaRule.findUnique({ where: { id } });
      if (!rule || rule.deletedAt) otaFail('规则不存在', 404);
      if (rule.revision !== q.revision) otaFail('规则已变化，请刷新', 409);
      await tx.otaRule.update({
        where: { id },
        data: { deletedAt: new Date(), enabled: false, revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'ota.rule.delete',
          targetType: 'OtaRule',
          targetId: id,
          detail: { revision: q.revision },
        },
      });
    });
    return this.adminRules();
  }
  async adminRuns(query: unknown) {
    const q = readOta(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          kind: z.enum(['AI', 'RENDER']).default('AI'),
        })
        .strict(),
      query,
    );
    if (q.kind === 'RENDER') {
      const [rows, total] = await Promise.all([
        this.db.otaRender.findMany({
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * 20,
          take: 20,
        }),
        this.db.otaRender.count(),
      ]);
      return {
        page: q.page,
        total,
        items: rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          scene: 'listing',
          status: r.status,
          charged: '0.00',
          errorCode: r.errorCode,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    }
    const [rows, total] = await Promise.all([
      this.db.otaRevision.findMany({
        where: { source: 'AI' },
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * 20,
        take: 20,
        include: {
          creation: { select: { scene: true } },
          request: { include: { reservation: true } },
        },
      }),
      this.db.otaRevision.count({ where: { source: 'AI' } }),
    ]);
    return {
      page: q.page,
      total,
      items: rows.map((r) => ({
        id: r.requestId!,
        userId: r.userId,
        scene: r.creation.scene,
        status: r.request!.status,
        charged: creditsString(
          (r.request!.reservation?.settled ?? 0n) - r.request!.failureRefundedCredits,
        ),
        errorCode: r.request!.errorCode,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }
  async uploadRuleAsset(userId: string, sessionId: string, bytes: Buffer) {
    const image = await prepareUpload(bytes),
      location = await this.engine.storage.forWrite(),
      id = randomUUID(),
      objectKey = location.prefix + '/ota-rules/' + id + '.' + image.extension;
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await tx.otaRuleAsset.create({
        data: {
          id,
          objectKey,
          storageDriver: location.driver,
          bucket: location.bucket,
          region: location.region,
          contentType: image.contentType,
          sizeBytes: BigInt(image.bytes.length),
        },
      });
    });
    try {
      await location.store.put(objectKey, image.bytes, image.contentType);
      await this.db.$transaction(async (tx) => {
        await this.engine.authorize(tx, userId, sessionId, true);
        await tx.otaRuleAsset.update({ where: { id }, data: { state: 'READY' } });
      });
    } catch {
      await this.db.otaRuleAsset.update({ where: { id }, data: { state: 'FAILED' } });
      otaFail('规则截图上传未完成', 502);
    }
    return { id };
  }
  async ruleAsset(id: string) {
    const asset = await this.db.otaRuleAsset.findFirst({ where: { id, state: 'READY' } });
    if (!asset) otaFail('规则截图不存在', 404);
    const store = await this.engine.storage.forAsset(asset);
    return { url: await store.signedDownloadUrl(asset.objectKey, 300) };
  }
}
