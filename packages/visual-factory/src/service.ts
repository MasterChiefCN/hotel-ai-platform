import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type VisualTemplate, type VisualTemplateVersion } from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine, type GenerationExtension } from '../../generation/src/engine';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount } from '../../billing/src/credits';
import { encryptSecret, decryptSecret } from '../../security/src';
import type {
  VisualCatalog,
  VisualCreationPage,
  VisualCreationView,
  VisualForm,
  VisualTemplateView,
  AdminVisualTemplate,
} from '../../contracts/src/visual-factory';
import {
  compileVisualPrompt,
  requiresReference,
  visualConfigSchema,
  visualFormSchema,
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
function templateView(t: VisualTemplate, v: VisualTemplateVersion): VisualTemplateView {
  const c = visualConfigSchema.parse(v.config);
  const config = {
    name: c.name,
    description: c.description,
    styles: c.styles,
    defaultStyle: c.defaultStyle,
    defaultModelId: c.defaultModelId,
  };
  const scene = sceneSchema.parse(t.scene);
  return {
    id: t.id,
    key: t.key,
    scene,
    versionId: v.id,
    version: v.version,
    ...config,
    requiresReference: requiresReference(scene),
  };
}
export class VisualFactory {
  constructor(readonly engine: GenerationEngine) {}
  get db() {
    return this.engine.db;
  }
  private encode(id: string, form: VisualForm) {
    return encryptSecret(
      JSON.stringify(form),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'visual-form:' + id + ':v1',
    );
  }
  private decode(id: string, value: string): VisualForm {
    return visualFormSchema.parse(
      JSON.parse(
        decryptSecret(value, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'visual-form:' + id + ':v1'),
      ),
    );
  }
  async catalog(): Promise<VisualCatalog> {
    const rows = await this.db.visualTemplate.findMany({
      where: { enabled: true, currentVersionId: { not: null } },
      include: { currentVersion: true },
      orderBy: [{ sort: 'asc' }, { key: 'asc' }],
    });
    return {
      templates: rows.map((t) => templateView(t, t.currentVersion!)),
      models: (await this.engine.models()).filter((m) => m.kind === 'image-generation'),
    };
  }
  private async thumbnail(userId: string, requestId: string) {
    const material = await this.db.material.findFirst({
      where: { userId, requestId, source: 'AIGC', state: 'READY' },
      select: { id: true },
    });
    return material ? (await this.engine.materials.detail(userId, material.id)).thumbnailUrl : null;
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
      sourceOperationRevisionId: work.sourceOperationRevisionId,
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
          if (!head.enabled || head.currentVersionId !== source.templateVersionId)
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
    agentExtension?: Pick<GenerationExtension, 'validate' | 'attach'> & {
      context: { facts: string; preferences: string[] };
      referenceGuidance?: string;
    },
  ) {
    const q = read(visualSubmitSchema, body);
    if (creationId && q.sourceOperationRevisionId) fail('来源只可在新建创作时设置');
    if (!!creationId !== !!q.parentId) fail('请选择同一创作的基准版本');
    const version = await this.db.visualTemplateVersion.findUnique({
      where: { id: q.form.templateVersionId },
      include: { template: true },
    });
    if (!version) fail('创作模板不存在', 404);
    const config = visualConfigSchema.parse(version.config);
    const scene = sceneSchema.parse(version.template.scene);
    if (!config.styles.includes(q.form.style)) fail('所选风格不属于此模板');
    if (!q.parentId && requiresReference(scene) && !q.form.materialIds.length)
      fail('此用途至少需要一张参考图片');
    if (!q.parentId && !requiresReference(scene) && !q.form.description)
      fail('请填写创作主题或描述');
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
    if (prompt.length > 8000) fail('创作要求过长');
    const workId = creationId ?? randomUUID();
    const revisionId = randomUUID();
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          ...q.form,
          parentId: q.parentId ?? null,
          creationId: creationId ?? null,
          ...(q.sourceOperationRevisionId
            ? { sourceOperationRevisionId: q.sourceOperationRevisionId }
            : {}),
        }),
      )
      .digest('hex');
    let sequence = 1;
    const result = await this.engine.create(
      userId,
      sessionId,
      {
        modelId: q.form.modelId,
        prompt,
        materialIds: q.form.materialIds,
        size: q.form.size,
        quality: 'auto',
        maxOutputTokens: 1024,
        idempotencyKey: q.idempotencyKey,
      },
      false,
      {
        kind: 'image-generation',
        fingerprint,
        validate: async (tx) => {
          await agentExtension?.validate(tx);
          if (q.sourceOperationRevisionId) {
            const source = await tx.operationRevision.findFirst({
              where: { id: q.sourceOperationRevisionId, userId, creation: { deletedAt: null } },
            });
            if (!source) fail('运营来源版本不存在', 404);
            if (
              source.requestId &&
              (await tx.aiRequest.findUniqueOrThrow({ where: { id: source.requestId } })).status !==
                'SUCCEEDED'
            )
              fail('运营来源尚未完成', 409);
          }
          // Account lock is already held. Admin publishers take the same template row lock.
          await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${version.templateId}::uuid FOR SHARE`;
          const head = await tx.visualTemplate.findUniqueOrThrow({
            where: { id: version.templateId },
          });
          if (!head.enabled || head.currentVersionId !== version.id)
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
                sourceOperationRevisionId: q.sourceOperationRevisionId,
                title: config.name + '创作 ' + new Date().toISOString().slice(0, 10),
              },
            });
          else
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
  async adminTemplates(): Promise<AdminVisualTemplate[]> {
    const rows = await this.db.visualTemplate.findMany({
      include: { versions: { orderBy: { version: 'desc' } } },
      orderBy: [{ sort: 'asc' }, { key: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      key: t.key,
      scene: sceneSchema.parse(t.scene),
      enabled: t.enabled,
      sort: t.sort,
      revision: t.revision,
      draft: t.draft ? visualConfigSchema.parse(t.draft) : null,
      versions: t.versions.map((v) => ({
        id: v.id,
        version: v.version,
        config: visualConfigSchema.parse(v.config),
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
        ? read(z.object({ revision, config: visualConfigSchema }).strict(), body)
        : action === 'settings'
          ? read(
              z
                .object({ revision, enabled: z.boolean(), sort: z.number().int().min(0).max(1000) })
                .strict(),
              body,
            )
          : read(z.object({ revision }).strict(), body);
    await this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, userId, sessionId, true);
        await tx.$queryRaw`SELECT id FROM "VisualTemplate" WHERE id=${id}::uuid FOR UPDATE`;
        const head = await tx.visualTemplate.findUnique({ where: { id } });
        if (!head) fail('模板不存在', 404);
        if (head.revision !== q.revision) fail('模板已变化，请刷新', 409);
        if (action === 'draft' && 'config' in q) {
          await tx.visualTemplate.update({
            where: { id },
            data: { draft: q.config as Prisma.InputJsonValue, revision: { increment: 1 } },
          });
        } else if (action === 'settings' && 'enabled' in q) {
          const settings = read(
            z
              .object({ revision, enabled: z.boolean(), sort: z.number().int().min(0).max(1000) })
              .strict(),
            body,
          );
          await tx.visualTemplate.update({
            where: { id },
            data: { enabled: settings.enabled, sort: settings.sort, revision: { increment: 1 } },
          });
        } else {
          if (!head.draft) fail('请先保存模板草稿', 409);
          const config = visualConfigSchema.parse(head.draft);
          if (config.defaultModelId) {
            const model = (await this.engine.models(tx)).find(
              (m) => m.id === config.defaultModelId && m.kind === 'image-generation',
            );
            if (
              !model ||
              (requiresReference(sceneSchema.parse(head.scene)) && model.maxReferenceImages === 0)
            )
              fail('默认模型不可用或不支持参考图', 409);
          }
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
            detail: { revision: q.revision },
          },
        });
      },
      { timeout: 10000 },
    );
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
          style: q.config.defaultStyle,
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
