import { generationPolicy, checkChars, checkContent } from '../../generation/src/limits';
import { clipContent } from '../../contracts/src/generation-limits';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type OperationTemplate, type OperationTemplateVersion } from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine, type GenerationExtension } from '../../generation/src/engine';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount } from '../../billing/src/credits';
import { encryptSecret, decryptSecret } from '../../security/src';
import { readOperationsProfile } from './profile';
import type {
  AdminOperationTemplate,
  OperationBrief,
  OperationCreation,
  OperationNode,
  OperationNodeDate,
  OperationNodeRule,
  OperationPage,
  OperationRevision,
  OperationsCatalog,
  OperationsProfile,
} from '../../contracts/src/operations';
import { nodeRuleSchema } from '../../contracts/src/operations';
import {
  configSchema,
  formSchema,
  outputSchema,
  parseOutput,
  sceneSchema,
  submitSchema,
  compileOperationPrompt,
  baseText,
} from './templates';
import { nodeDateOf } from './nodes';
function fail(message: string, status = 400): never {
  throw new BillingError(status, message);
}
function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const q = schema.safeParse(body);
  if (!q.success) fail('运营创作参数无效，请检查输入');
  return q.data;
}
function templateView(t: OperationTemplate, v: OperationTemplateVersion) {
  const { prompt: _prompt, ...config } = configSchema.parse(v.config);
  void _prompt;
  return {
    id: t.id,
    scene: sceneSchema.parse(t.scene),
    versionId: v.id,
    version: v.version,
    ...config,
    defaultModelId: null,
  };
}
/** Prisma 把 JSON 列的 NULL 读成 DbNull，规则字段统一收成 null 或已校验的规则。 */
function readRule(value: unknown): OperationNodeRule | null {
  if (value === null || value === undefined || value === Prisma.DbNull || value === Prisma.JsonNull)
    return null;
  return nodeRuleSchema.parse(value);
}
function nodeView(node: {
  id: string;
  name: string;
  description: string;
  month: number | null;
  day: number | null;
  brief: string | null;
  rule: unknown;
  enabled: boolean;
  sort: number;
  revision: number;
}): OperationNode {
  const rule = readRule(node.rule);
  return {
    id: node.id,
    name: node.name,
    description: node.description,
    month: node.month,
    day: node.day,
    brief: node.brief,
    rule,
    enabled: node.enabled,
    sort: node.sort,
    revision: node.revision,
    date: safeNodeDate({ month: node.month, day: node.day, rule }),
  };
}
/** 月日与规则都换不出具体日期的节点不上首页，保存时直接挡掉。 */
function safeNodeDate(node: Parameters<typeof nodeDateOf>[0]): OperationNodeDate | null {
  try {
    return nodeDateOf(node);
  } catch {
    return null;
  }
}
const snapshotSchema = z.object({
  // 旧版本的来源仅保留为数据库审计关联，不再作为可提交表单字段。
  form: formSchema.extend({ sourceOtaRevisionId: z.uuid().optional() }).transform((value) => {
    const { sourceOtaRevisionId: _source, ...form } = value;
    void _source;
    return form;
  }),
  instruction: z.string(),
  output: outputSchema.nullable(),
});
export class Operations {
  constructor(readonly engine: GenerationEngine) {}
  get db() {
    return this.engine.db;
  }
  private encode(id: string, value: unknown) {
    return encryptSecret(
      JSON.stringify(value),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'operations:' + id + ':v1',
    );
  }
  private decode(id: string, encrypted: string): unknown {
    return JSON.parse(
      decryptSecret(encrypted, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'operations:' + id + ':v1'),
    );
  }
  async catalog(): Promise<OperationsCatalog> {
    const [templates, generation, nodes] = await Promise.all([
      this.db.operationTemplate.findMany({
        where: { enabled: true, currentVersionId: { not: null } },
        include: { currentVersion: true },
        orderBy: [{ sort: 'asc' }, { scene: 'asc' }],
      }),
      this.engine.capabilities('text'),
      this.db.operationNode.findMany({
        where: { enabled: true },
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return {
      templates: templates.map((t) => templateView(t, t.currentVersion!)),
      generation,
      nodes: nodes.map(nodeView),
    };
  }
  async profile(userId: string): Promise<OperationsProfile> {
    return readOperationsProfile(this.db, this.engine.env.CHANNEL_ENCRYPTION_KEY, userId);
  }
  async saveProfile(userId: string, sessionId: string, body: unknown) {
    const q = read(
      z.object({ facts: z.string().trim(), revision: z.number().int().min(0) }).strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      checkChars(q.facts, (await generationPolicy(tx)).limits.textInputChars, '常用资料');
      const p = await tx.operationsProfile.findUnique({ where: { userId } });
      if ((p?.revision ?? 0) !== q.revision) fail('常用资料已变化，请刷新', 409);
      await tx.operationsProfile.upsert({
        where: { userId },
        create: { userId, encryptedFacts: this.encode('profile:' + userId, q.facts) },
        update: {
          encryptedFacts: this.encode('profile:' + userId, q.facts),
          revision: { increment: 1 },
        },
      });
    });
    return this.profile(userId);
  }
  async detail(userId: string, id: string): Promise<OperationCreation> {
    const w = await this.db.operationCreation.findFirst({
      where: { id, userId, deletedAt: null },
      include: { revisions: { orderBy: { sequence: 'asc' } } },
    });
    if (!w) fail('创作不存在', 404);
    return {
      id: w.id,
      title: w.title,
      scene: sceneSchema.parse(w.scene),
      updatedAt: w.updatedAt.toISOString(),
      revisions: await Promise.all(w.revisions.map((r) => this.revision(userId, r.id))),
    };
  }
  async revision(userId: string, id: string): Promise<OperationRevision> {
    const r = await this.db.operationRevision.findFirst({
      where: { id, userId, creation: { deletedAt: null } },
      include: { templateVersion: { include: { template: true } } },
    });
    if (!r) fail('创作版本不存在', 404);
    const snapshot = snapshotSchema.parse(this.decode(r.id, r.encryptedSnapshot));
    const generation = r.requestId ? await this.engine.view(r.requestId, userId) : null;
    const rawText = generation?.text ?? '';
    const output =
      snapshot.output ??
      (generation?.status === 'SUCCEEDED' ? parseOutput(rawText, r.action) : null);
    return {
      id: r.id,
      sequence: r.sequence,
      parentId: r.parentId,
      source: r.source === 'AI' ? 'AI' : 'EDIT',
      action: r.action as OperationRevision['action'],
      instruction: snapshot.instruction,
      createdAt: r.createdAt.toISOString(),
      template: templateView(r.templateVersion.template, r.templateVersion),
      form: snapshot.form,
      generation,
      output,
      rawText,
      formatError: generation?.status === 'SUCCEEDED' && !output,
    };
  }
  async list(userId: string, query: unknown): Promise<OperationPage> {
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
    const where: Prisma.OperationCreationWhereInput = {
      userId,
      deletedAt: null,
      ...(q.scene ? { scene: q.scene } : {}),
    };
    if (q.status) {
      const heads = await this.db.$queryRaw<
        { creationId: string; status: string }[]
      >`SELECT DISTINCT ON (r."creationId") r."creationId", COALESCE(a.status::text,'SUCCEEDED') AS status FROM "OperationRevision" r LEFT JOIN "AiRequest" a ON a.id=r."requestId" WHERE r."userId"=${userId}::uuid ORDER BY r."creationId",r.sequence DESC`;
      where.id = { in: heads.filter((h) => h.status === q.status).map((h) => h.creationId) };
    }
    const [rows, total] = await Promise.all([
      this.db.operationCreation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * 12,
        take: 12,
        include: {
          _count: { select: { revisions: true } },
          revisions: { orderBy: { sequence: 'desc' }, take: 1 },
        },
      }),
      this.db.operationCreation.count({ where }),
    ]);
    return {
      page: q.page,
      total,
      items: await Promise.all(
        rows.map(async (w) => ({
          id: w.id,
          title: w.title,
          scene: sceneSchema.parse(w.scene),
          updatedAt: w.updatedAt.toISOString(),
          versionCount: w._count.revisions,
          status: w.revisions[0]?.requestId
            ? (await this.engine.view(w.revisions[0].requestId, userId)).status
            : ('SUCCEEDED' as const),
        })),
      ),
    };
  }
  async retry(userId: string, sessionId: string, creationId: string, body: unknown) {
    const q = read(z.object({ revisionId: z.uuid(), idempotencyKey: z.uuid() }).strict(), body);
    const source = await this.db.operationRevision.findFirst({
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
        kind: 'text',
        fingerprint: 'retry:operations:' + source.id,
        validate: async (tx) => {
          const version = await tx.operationTemplateVersion.findUniqueOrThrow({
            where: { id: source.templateVersionId },
          });
          await tx.$queryRaw`SELECT id FROM "OperationTemplate" WHERE id=${version.templateId}::uuid FOR SHARE`;
          const head = await tx.operationTemplate.findUniqueOrThrow({
            where: { id: version.templateId },
          });
          if (!head.enabled || head.currentVersionId !== source.templateVersionId)
            fail('模板已更新或停用，请重新选择创作设置', 409);

          if (
            !(await tx.operationRevision.count({
              where: { id: source.id, userId, creationId, creation: { deletedAt: null } },
            }))
          )
            fail('创作已删除', 404);
        },
        attach: async (tx, requestId) => {
          const sequence =
            (await tx.operationRevision.count({ where: { creationId, userId } })) + 1;
          await tx.operationRevision.create({
            data: {
              id: rid,
              userId,
              creationId,
              parentId: source.id,
              templateVersionId: source.templateVersionId,
              requestId,
              sequence,
              idempotencyKey: q.idempotencyKey,
              source: 'AI',
              action: source.action,
              sourceOtaRevisionId: source.sourceOtaRevisionId,
              encryptedSnapshot: this.encode(
                rid,
                snapshotSchema.parse(this.decode(source.id, source.encryptedSnapshot)),
              ),
            },
          });
          await tx.operationCreation.update({
            where: { id: creationId },
            data: { updatedAt: new Date() },
          });
          await tx.auditLog.create({
            data: {
              actorId: userId,
              action: 'operations.retried',
              targetType: 'AiRequest',
              targetId: requestId,
              detail: { sourceRequestId: source.requestId, sourceRevisionId: source.id },
            },
          });
        },
      },
    );
    const revision = await this.db.operationRevision.findUniqueOrThrow({
      where: { requestId: generation.id },
    });
    return { creationId, revisionId: revision.id, generation };
  }
  async submit(
    userId: string,
    sessionId: string,
    body: unknown,
    creationId?: string,
    agentExtension?: Pick<GenerationExtension, 'validate' | 'attach' | 'modelId' | 'policy'>,
  ) {
    const q = read(submitSchema, body);
    const legacyForm = { ...q.form };
    delete q.form.modelId;
    if (
      !!creationId !== !!q.parentId ||
      (!creationId && q.action !== 'generate') ||
      (creationId && q.action === 'generate')
    )
      fail('请选择同一创作的基准版本');
    if (q.action === 'refine' && !q.instruction) fail('请填写调整要求');
    const v = await this.db.operationTemplateVersion.findUnique({
      where: { id: q.form.templateVersionId },
      include: { template: true },
    });
    if (!v) fail('运营模板不存在', 404);
    const config = configSchema.parse(v.config),
      scene = sceneSchema.parse(v.template.scene);
    if (!config.styles.includes(q.form.style)) fail('所选风格不属于此模板');
    if (Object.keys(q.form.values).some((k) => !config.fields.some((f) => f.key === k)))
      fail('表单包含此模板未开放的字段');
    for (const f of config.fields)
      if (f.required && !q.form.values[f.key]) fail('请填写' + f.label);
    if (q.action === 'storyboard' && scene !== 'video') fail('仅短视频支持生成分镜');
    const parent = q.parentId ? await this.revision(userId, q.parentId) : null;
    if (
      parent &&
      (parent.template.id !== v.templateId ||
        (parent.generation && parent.generation.status !== 'SUCCEEDED'))
    )
      fail('基准版本尚未完成或用途不匹配', 409);
    const prompt = compileOperationPrompt(
      scene,
      config,
      q.form,
      q.action === 'refine' && parent?.output?.shots.length ? 'storyboard' : q.action,
      q.instruction,
      parent
        ? clipContent(
            baseText(parent.output, parent.rawText),
            (agentExtension?.policy ?? (await generationPolicy(this.db))).limits
              .contextSnippetChars,
          )
        : '',
    );

    const id = creationId ?? randomUUID(),
      rid = randomUUID();
    const fingerprintOf = (form: typeof q.form) =>
      createHash('sha256')
        .update(
          JSON.stringify({
            purpose: 'operations',
            form,
            creationId: creationId ?? null,
            parentId: q.parentId ?? null,
            action: q.action,
            instruction: q.instruction,
          }),
        )
        .digest('hex');
    let sequence = 1;
    const result = await this.engine.create(
      userId,
      sessionId,
      {
        kind: 'text',
        modelId: legacyForm.modelId,
        prompt,
        materialIds: q.form.materialIds,
        size: 'auto',
        quality: 'auto',
        maxOutputTokens: 4096,
        idempotencyKey: q.idempotencyKey,
      },
      false,
      {
        kind: 'text',
        policy: agentExtension?.policy,
        modelId: agentExtension?.modelId,
        fingerprint: fingerprintOf(q.form),
        legacyFingerprint: fingerprintOf(legacyForm),
        validate: async (tx) => {
          await agentExtension?.validate(tx);
          const policy = agentExtension?.policy ?? (await generationPolicy(tx));
          checkContent([q.form.facts, q.form.values, q.instruction], policy.limits.textInputChars);
          checkChars(config.prompt, policy.limits.templatePromptChars, '模板提示词');
          const occupied = await tx.operationRevision.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
          });
          if (occupied) fail('此请求标识已用于其他创作操作', 409);
          await tx.$queryRaw`SELECT id FROM "OperationTemplate" WHERE id=${v.templateId}::uuid FOR SHARE`;
          const head = await tx.operationTemplate.findUniqueOrThrow({
            where: { id: v.templateId },
          });
          if (!head.enabled || head.currentVersionId !== v.id)
            fail('模板已更新或停用，请刷新并重新选择', 409);
          if (creationId && q.parentId) {
            const p = await tx.operationRevision.findFirst({
              where: { id: q.parentId, creationId, userId, creation: { deletedAt: null } },
            });
            if (!p) fail('基准版本不存在', 404);
            sequence = (await tx.operationRevision.count({ where: { creationId, userId } })) + 1;
          }
        },
        attach: async (tx, requestId) => {
          if (!creationId)
            await tx.operationCreation.create({
              data: {
                id,
                userId,
                scene,
                title: (q.form.values.topic || config.name).slice(0, 120),
              },
            });
          else
            await tx.operationCreation.update({ where: { id }, data: { updatedAt: new Date() } });
          await tx.operationRevision.create({
            data: {
              id: rid,
              userId,
              creationId: id,
              parentId: q.parentId,
              requestId,
              templateVersionId: v.id,
              idempotencyKey: q.idempotencyKey,
              sequence,
              source: 'AI',
              action: q.action,
              encryptedSnapshot: this.encode(rid, {
                form: q.form,
                instruction: q.instruction,
                output: null,
              }),
            },
          });
          await agentExtension?.attach(tx, requestId);
        },
      },
    );
    const r = await this.db.operationRevision.findUnique({
      where: { requestId: result.id },
      include: { creation: true },
    });
    if (!r || r.userId !== userId) fail('此请求标识已用于其他生成', 409);
    if (r.creation.deletedAt) fail('创作已删除', 404);
    return { creationId: r.creationId, revisionId: r.id, generation: result };
  }
  async edit(userId: string, sessionId: string, creationId: string, body: unknown) {
    const q = read(
      z.object({ parentId: z.uuid(), idempotencyKey: z.uuid(), output: outputSchema }).strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const old = await tx.operationRevision.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
      });
      if (old) {
        const snap = snapshotSchema.parse(this.decode(old.id, old.encryptedSnapshot));
        if (
          old.creationId !== creationId ||
          old.parentId !== q.parentId ||
          old.source !== 'EDIT' ||
          JSON.stringify(snap.output) !== JSON.stringify(q.output)
        )
          fail('同一幂等标识的参数不同', 409);
        const work = await tx.operationCreation.findFirst({
          where: { id: creationId, userId, deletedAt: null },
        });
        if (!work) fail('创作不存在', 404);
        return;
      }
      const parent = await tx.operationRevision.findFirst({
        where: { id: q.parentId, creationId, userId, creation: { deletedAt: null } },
      });
      if (!parent) fail('基准版本不存在', 404);
      if (parent.requestId) {
        const request = await tx.aiRequest.findUniqueOrThrow({ where: { id: parent.requestId } });
        if (request.status !== 'SUCCEEDED') fail('此版本尚未完成', 409);
      }
      const snap = snapshotSchema.parse(this.decode(parent.id, parent.encryptedSnapshot));
      const id = randomUUID(),
        sequence = (await tx.operationRevision.count({ where: { creationId, userId } })) + 1;
      await tx.operationRevision.create({
        data: {
          id,
          userId,
          creationId,
          parentId: parent.id,
          templateVersionId: parent.templateVersionId,
          idempotencyKey: q.idempotencyKey,
          sequence,
          source: 'EDIT',
          action: 'edit',
          encryptedSnapshot: this.encode(id, {
            form: snap.form,
            instruction: '',
            output: q.output,
          }),
          sourceOtaRevisionId: parent.sourceOtaRevisionId,
        },
      });
      await tx.operationCreation.update({
        where: { id: creationId },
        data: { updatedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'operations.edited',
          targetType: 'OperationCreation',
          targetId: creationId,
          detail: { sequence },
        },
      });
    });
    return this.detail(userId, creationId);
  }
  async change(userId: string, sessionId: string, id: string, body?: unknown) {
    const q =
      body === undefined
        ? null
        : read(z.object({ title: z.string().trim().min(1).max(120) }).strict(), body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const w = await tx.operationCreation.findFirst({ where: { id, userId } });
      if (!w || (q && w.deletedAt)) fail('创作不存在', 404);
      if (w.deletedAt) return;
      await tx.operationCreation.update({
        where: { id },
        data: q ? { title: q.title } : { deletedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: q ? 'operations.renamed' : 'operations.deleted',
          targetType: 'OperationCreation',
          targetId: id,
          detail: {},
        },
      });
    });
    return { message: q ? '创作名称已保存' : '创作记录已删除' };
  }
  async brief(userId: string, id: string, query: unknown): Promise<OperationBrief> {
    const q = read(
        z.object({ idea: z.coerce.number().int().min(0).max(8).default(0) }).strict(),
        query,
      ),
      r = await this.revision(userId, id);
    if (r.generation && r.generation.status !== 'SUCCEEDED') fail('创作尚未完成', 409);
    const suggestion = r.output?.imageSuggestions[q.idea];
    if (q.idea && !suggestion) fail('配图建议不存在', 404);
    const materials = await this.db.material.findMany({
      where: { id: { in: r.form.materialIds }, userId, state: 'READY' },
      select: { id: true },
    });
    return {
      revisionId: r.id,
      title: r.output?.title ?? r.form.values.topic ?? '运营配图',
      description: [
        suggestion ?? '制作一张与本文内容相符的宣传封面，保持真实酒店事实。',
        '资料：' + r.form.facts,
        '内容摘要：' +
          clipContent(
            baseText(r.output, r.rawText),
            (await generationPolicy(this.db)).limits.contextSnippetChars,
          ),
      ].join('\n'),
      materialIds: r.form.materialIds.filter((id) => materials.some((m) => m.id === id)),
    };
  }
  async adminTemplates(): Promise<AdminOperationTemplate[]> {
    const rows = await this.db.operationTemplate.findMany({
      include: { versions: { orderBy: { version: 'desc' } } },
      orderBy: [{ sort: 'asc' }, { scene: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      scene: sceneSchema.parse(t.scene),
      enabled: t.enabled,
      sort: t.sort,
      revision: t.revision,
      draft: t.draft ? configSchema.parse(t.draft) : null,
      versions: t.versions.map((v) => ({
        id: v.id,
        version: v.version,
        config: configSchema.parse(v.config),
        createdAt: v.createdAt.toISOString(),
      })),
    }));
  }
  async adminWrite(
    userId: string,
    sessionId: string,
    id: string,
    action: 'draft' | 'publish' | 'settings',
    body: unknown,
  ) {
    const revision = z.number().int().positive();
    const q =
      action === 'draft'
        ? read(z.object({ revision, config: configSchema }).strict(), body)
        : action === 'settings'
          ? read(
              z
                .object({ revision, enabled: z.boolean(), sort: z.number().int().min(0).max(1000) })
                .strict(),
              body,
            )
          : read(z.object({ revision }).strict(), body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      const limits = (await generationPolicy(tx)).limits;
      if ('config' in q)
        checkChars(configSchema.parse(q.config).prompt, limits.templatePromptChars, '模板提示词');
      await tx.$queryRaw`SELECT id FROM "OperationTemplate" WHERE id=${id}::uuid FOR UPDATE`;
      const t = await tx.operationTemplate.findUnique({ where: { id } });
      if (!t) fail('模板不存在', 404);
      if (t.revision !== q.revision) fail('模板已变化，请刷新', 409);
      if ('config' in q)
        await tx.operationTemplate.update({
          where: { id },
          data: { draft: q.config as Prisma.InputJsonValue, revision: { increment: 1 } },
        });
      else if ('enabled' in q) {
        const settings = read(
          z
            .object({ revision, enabled: z.boolean(), sort: z.number().int().min(0).max(1000) })
            .strict(),
          body,
        );
        await tx.operationTemplate.update({
          where: { id },
          data: { enabled: settings.enabled, sort: settings.sort, revision: { increment: 1 } },
        });
      } else {
        if (!t.draft) fail('请先保存草稿', 409);
        const config = configSchema.parse(t.draft);
        checkChars(config.prompt, limits.templatePromptChars, '模板提示词');

        const last = await tx.operationTemplateVersion.findFirst({
          where: { templateId: id },
          orderBy: { version: 'desc' },
        });
        const version = await tx.operationTemplateVersion.create({
          data: {
            templateId: id,
            version: (last?.version ?? 0) + 1,
            config: config as Prisma.InputJsonValue,
          },
        });
        await tx.operationTemplate.update({
          where: { id },
          data: { currentVersionId: version.id, draft: Prisma.DbNull, revision: { increment: 1 } },
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'operations.template.' + action,
          targetType: 'OperationTemplate',
          targetId: id,
          detail: { revision: q.revision },
        },
      });
    });
    return this.adminTemplates();
  }
  preview(body: unknown) {
    const q = read(z.object({ scene: sceneSchema, config: configSchema }).strict(), body);
    return {
      prompt: compileOperationPrompt(
        q.scene,
        q.config,
        {
          templateVersionId: randomUUID(),
          modelId: randomUUID(),
          facts: '示例资料：房型含双早，其他权益未提供。',
          style: q.config.defaultStyle,
          length: '标准',
          platform: '通用',
          duration: '30秒',
          values: { topic: '示例创作主题' },
          materialIds: [],
        },
        'generate',
      ),
      fields: q.config.fields,
      sections: q.config.sections,
    };
  }
  async nodes(): Promise<OperationNode[]> {
    const rows = await this.db.operationNode.findMany({
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return rows.map(nodeView);
  }
  async saveNode(userId: string, sessionId: string, id: string, body: unknown) {
    const q = read(
      z
        .object({
          revision: z.number().int().positive(),
          name: z.string().trim().min(1).max(40),
          description: z.string().trim().max(200),
          month: z.number().int().min(1).max(12).nullable(),
          day: z.number().int().min(1).max(31).nullable(),
          rule: nodeRuleSchema.nullable(),
          brief: z.string().trim().max(600).nullable(),
          enabled: z.boolean(),
          sort: z.number().int().min(0).max(1000),
        })
        .strict()
        .refine((q) => (q.month === null) === (q.day === null))
        .refine(
          (q) =>
            q.month === null ||
            new Date(Date.UTC(2000, q.month - 1, q.day!)).getUTCMonth() === q.month - 1,
        )
        .refine((q) => q.rule === null || q.month === null),
      body,
    );
    if ((q.rule !== null || q.month !== null) && safeNodeDate(q) === null)
      fail('节点日期无法换算，请检查月日或日期规则');
    const { revision, rule, brief, ...data } = q;
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      const changed = await tx.operationNode.updateMany({
        where: { id, revision },
        data: {
          ...data,
          brief: brief === '' ? null : brief,
          rule: rule === null ? Prisma.DbNull : rule,
          revision: { increment: 1 },
        },
      });
      if (!changed.count) fail('节点不存在或已变化，请刷新', 409);
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'operations.node.saved',
          targetType: 'OperationNode',
          targetId: id,
          detail: { revision },
        },
      });
    });
    return this.nodes();
  }
}
