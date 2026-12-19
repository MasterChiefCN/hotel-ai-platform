import { generationPolicy, runPolicy, checkChars } from '../../generation/src/limits';
import { globalModels } from '../../generation/src/settings';
import { resolveVideoQuote } from '../../generation/src/video-quote';
import { videoPromptDirection } from '../../generation/src/video';
import { roomLightingLabels, videoDurations, videoRatios } from '../../contracts/src/video-tools';
import { createHash, randomUUID } from 'node:crypto';
import type { AgentActionProposal, AgentRun, AgentStep, Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AgentActionProposalView, AgentToolName } from '../../contracts/src/agent';
import { creditsString, parseCredits } from '../../contracts/src/credits';
import { currentCreditRatesSchema } from '../../contracts/src/prices';
import { visualFreeTemplate } from '../../contracts/src/visual-factory';
import { lockAccount, requireActiveSubscription } from '../../billing/src/credits';
import { BillingError } from '../../billing/src/calendar';
import { requireVideoEntitlement, videoPlanBlock } from '../../billing/src/plan-features';
import { proposalSchema, submitSchema, type ProposalAction } from './config';
import { declinesImage } from './image-intent';
import { omitsHotelLogo } from './image-references';
import { agentMemoryContext, requireAgentMemory } from './memory';
import { fail, parse, type AgentPlatform } from './service';
import { automaticSkillSelectionVersion } from './skills';

type Tx = Prisma.TransactionClient;
const storedSchema = proposalSchema.extend({
  materialIds: z.array(z.uuid()),
  referenceMaterialIds: z.array(z.uuid()),
  templateVersionId: z.uuid().optional(),
  video: z
    .object({
      token: z.string(),
      modelRevision: z.int().nonnegative(),
      duration: z.literal(videoDurations),
      ratio: z.enum(videoRatios),
      materialNames: z.array(z.string()),
      disclaimer: z.string().optional(),
    })
    .optional(),
});
const decisionSchema = z
  .object({ revision: z.number().int().positive(), idempotencyKey: z.uuid() })
  .strict();
function directionOf(data: z.infer<typeof storedSchema>) {
  const { action } = data;
  if (action.tool === 'generate_video') {
    const direction = videoPromptDirection({
      ...action.args,
      duration: data.video!.duration,
      materialIds: data.materialIds,
    });
    const { tool, lighting } = action.args;
    return tool === 'room' && lighting
      ? `${direction} 客房光线：${roomLightingLabels[lighting]}。`
      : direction;
  }
  return action.tool === 'generate_image' ? action.args.description : action.args.instruction;
}

export class AgentProposals {
  constructor(readonly p: AgentPlatform) {}
  content(row: AgentActionProposal) {
    return storedSchema.parse(this.p.open(row.id + ':proposal', row.encryptedContent));
  }
  async pending(taskId: string, db: Tx | typeof this.p.db = this.p.db) {
    return db.agentActionProposal.findFirst({ where: { taskId, status: 'PENDING' } });
  }
  async create(run: AgentRun, lease: string, step: AgentStep, raw: unknown) {
    const value = proposalSchema.parse(raw),
      input = submitSchema.parse(this.p.open(run.id, run.encryptedInput));
    if (value.action.tool !== 'generate_video' && declinesImage(input.message))
      fail('用户本轮不需要图片，不提出图片建议');
    const memory = agentMemoryContext(await this.p.memory(run.userId));
    const template =
      value.action.tool === 'generate_image'
        ? visualFreeTemplate((await this.p.visual.catalog()).templates)
        : null;
    return this.p.write(run, lease, async (tx) => {
      const old = await tx.agentActionProposal.findUnique({ where: { id: step.id } });
      if (old) return { status: 'AWAITING_APPROVAL', proposalId: old.id };
      const { run: latest, current } = await this.p.guard(tx, run, lease);
      const original = await tx.agentConfigVersion.findUniqueOrThrow({
        where: { id: run.configVersionId },
      });
      const config = this.p.runConfig(run, original.config);
      if (await this.pending(run.taskId, tx)) fail('请先处理当前建议', 409);
      if (value.action.tool === 'generate_video') {
        if (!current.tools.includes('generate_video') || !config.tools.includes('generate_video'))
          fail('助手的「视频生成」工具尚未启用', 409);
        await this.createVideo(tx, run, step.id, value, value.action.args, input);
        await this.p.touch(tx, run.taskId);
        return { status: 'AWAITING_APPROVAL', proposalId: step.id };
      }
      if (
        !current.tools.includes(value.action.tool) ||
        !config.tools.includes(value.action.tool) ||
        !current.imageModelId ||
        current.maxImages < 1 ||
        latest.imageCount >= config.maxImages
      )
        fail('图片工具未启用或本批次图片次数已用完', 409);
      const model = (await this.p.engine.models(tx)).find(
        (m) => m.id === config.imageModelId && m.kind === 'image-generation',
      );
      if (!model || model.rates.kind !== 'image-generation') fail('图片生成服务暂不可用', 409);
      value.action.args.useHotelLogo =
        !!memory.logoMaterialId &&
        (value.action.args.useHotelLogo ?? true) &&
        !omitsHotelLogo(input.message);
      const selected =
        value.action.tool === 'generate_image'
          ? (value.action.args.materialIds ?? input.materialIds)
          : input.materialIds;
      if (value.action.tool === 'generate_image') value.action.args.materialIds = selected;
      let templateVersionId = template?.versionId,
        baseId: string | undefined;
      if (value.action.tool === 'revise_image') {
        if (input.targetArtifactId && input.targetArtifactId !== value.action.args.artifactId)
          fail('调整目标与当前选中成果不一致');
        const artifact = await tx.agentArtifact.findFirst({
          where: { id: value.action.args.artifactId, taskId: run.taskId, userId: run.userId },
        });
        if (!artifact?.visualRevisionId) fail('请选择本对话的图片成果', 404);
        const parent = await tx.visualRevision.findFirst({
          where: {
            id: artifact.visualRevisionId,
            userId: run.userId,
            creation: { deletedAt: null },
          },
        });
        if (!parent) fail('基准图片不可用', 409);
        templateVersionId = parent.templateVersionId;
        baseId = (
          await tx.material.findFirst({
            where: { requestId: parent.requestId, userId: run.userId, state: 'READY' },
          })
        )?.id;
        if (!baseId) fail('基准图片已删除', 409);
      }
      if (!templateVersionId) fail('自由创作模板不可用', 409);
      const references = [
        ...new Set([
          ...(baseId ? [baseId] : []),
          ...selected,
          ...(value.action.args.useHotelLogo && memory.logoMaterialId
            ? [memory.logoMaterialId]
            : []),
        ]),
      ];
      if (references.length > model.maxReferenceImages)
        fail('参考图、Logo与基准图超过本次数量上限', 400);
      await this.p.engine.references.check(tx, run.userId, references);
      await tx.agentActionProposal.create({
        data: {
          id: step.id,
          userId: run.userId,
          taskId: run.taskId,
          runId: run.id,
          modelId: model.id,
          quotedCredits: parseCredits(model.rates.creditsPerImage),
          encryptedContent: this.p.seal(step.id + ':proposal', {
            ...value,
            materialIds: selected,
            referenceMaterialIds: references,
            templateVersionId,
          }),
        },
      });
      await this.p.touch(tx, run.taskId);
      return { status: 'AWAITING_APPROVAL', proposalId: step.id };
    });
  }
  private async createVideo(
    tx: Tx,
    run: AgentRun,
    id: string,
    value: z.infer<typeof proposalSchema>,
    args: Extract<ProposalAction, { tool: 'generate_video' }>['args'],
    input: z.infer<typeof submitSchema>,
  ) {
    const period = await requireActiveSubscription(tx, run.userId);
    requireVideoEntitlement(period.entitlements);
    const artifactId =
      args.artifactId ??
      (args.materialIds || input.materialIds.length ? undefined : input.targetArtifactId);
    let materialIds = args.materialIds ?? input.materialIds;
    if (args.source === 'text') {
      if (args.materialIds || args.artifactId || args.tool !== 'prompt')
        fail('文生视频仅使用提示词');
      materialIds = [];
    } else if (artifactId) {
      if (args.materialIds || (input.targetArtifactId && input.targetArtifactId !== artifactId))
        fail('请明确选择参考图片');
      const artifact = await tx.agentArtifact.findFirst({
        where: { id: artifactId, taskId: run.taskId, userId: run.userId },
      });
      const revision =
        artifact?.visualRevisionId &&
        (await tx.visualRevision.findFirst({
          where: {
            id: artifact.visualRevisionId,
            userId: run.userId,
            creation: { deletedAt: null },
          },
        }));
      const material =
        revision &&
        (await tx.material.findFirst({
          where: { requestId: revision.requestId, userId: run.userId, state: 'READY' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }));
      if (!material) fail('请选择本对话中可用的图片成果');
      materialIds = [material.id];
      args.artifactId = artifactId;
    }
    const quote = await resolveVideoQuote(tx, { ...args, materialIds });
    videoPromptDirection({ ...args, duration: quote.duration, materialIds });
    const materials = await this.p.engine.materials.check(tx, run.userId, materialIds);
    await tx.agentActionProposal.create({
      data: {
        id,
        userId: run.userId,
        taskId: run.taskId,
        runId: run.id,
        modelId: quote.selected.model.id,
        quotedCredits: quote.credits,
        encryptedContent: this.p.seal(id + ':proposal', {
          ...value,
          materialIds,
          referenceMaterialIds: materialIds,
          video: {
            duration: quote.duration,
            ratio: quote.ratio,
            modelRevision: quote.modelRevision,
            token: quote.token,
            disclaimer: quote.disclaimer,
            materialNames: materials.map((item) => item.name),
          },
        } satisfies z.infer<typeof storedSchema>),
      },
    });
  }
  async issue(
    row: AgentActionProposal,
    db: Tx | typeof this.p.db = this.p.db,
  ): Promise<string | null> {
    const [run, memory, published] = await Promise.all([
      db.agentRun.findUniqueOrThrow({ where: { id: row.runId } }),
      db.agentMemory.findUnique({ where: { userId: row.userId } }),
      this.p.published(db),
    ]);
    if (run.skillContextPurged) return '方案使用的技能已更新或删除，请重新提出需求';
    const data = this.content(row);
    const loadedSkills = await db.agentRunSkill.findMany({ where: { runId: run.id } });
    if (
      loadedSkills.length &&
      (await db.agentSkill.count({
        where: {
          id: { in: loadedSkills.map((s) => s.skillId) },
          enabled: true,
          ...(run.skillSelectionVersion === automaticSkillSelectionVersion
            ? { autoSelectable: true }
            : {}),
        },
      })) !== loadedSkills.length
    )
      return '方案使用的技能已停用，请重新整理需求';
    if (
      row.status === 'PENDING' &&
      run.generationPolicy &&
      JSON.stringify(runPolicy(run).limits) !== JSON.stringify((await generationPolicy(db)).limits)
    )
      return '生成参数已更新，请重新整理方案';
    if (run.stopRequested) return '原任务已停止，请重新提出需求';
    if (
      !memory ||
      memory.revision !== run.memoryRevision ||
      memory.profileRevision !== run.profileRevision
    )
      return '酒店资料或偏好已更新，请重新整理方案';
    if (
      !published?.config.enabled ||
      published.id !== run.configVersionId ||
      !published.config.tools.includes(data.action.tool)
    )
      return '助手配置已变化，请重新整理方案';
    if (data.action.tool === 'generate_video') {
      const blocked = await videoPlanBlock(db, row.userId);
      if (blocked) return blocked;
      const { args } = data.action;
      const { duration, ratio, token } = data.video!;
      try {
        const quote = await resolveVideoQuote(db, {
          ...args,
          materialIds: data.materialIds,
          duration,
          ratio,
        });
        if (
          quote.token !== token ||
          quote.selected.model.id !== row.modelId ||
          quote.credits !== row.quotedCredits
        )
          return '视频配置已更新，请重新整理方案';
        await this.p.engine.materials.check(db, row.userId, data.materialIds);
      } catch (error) {
        if (!(error instanceof BillingError)) throw error;
        return '视频规格或参考图已不可用，请重新整理方案';
      }
      return null;
    }
    if (published.config.imageModelId !== row.modelId || published.config.maxImages < 1)
      return '助手配置已变化，请重新整理方案';
    const model = (await this.p.engine.models(db)).find(
      (m) => m.id === row.modelId && m.kind === 'image-generation',
    );
    if (
      model?.rates.kind !== 'image-generation' ||
      parseCredits(model.rates.creditsPerImage) !== row.quotedCredits
    )
      return '图片服务或价格已更新，请重新整理方案';
    if (
      data.referenceMaterialIds.length > model.maxReferenceImages ||
      (await db.material.count({
        where: { id: { in: data.referenceMaterialIds }, userId: row.userId, state: 'READY' },
      })) !== data.referenceMaterialIds.length
    )
      return '参考素材已不可用或超出数量上限，请重新整理方案';
    const version = await db.visualTemplateVersion.findUnique({
      where: { id: data.templateVersionId! },
      include: { template: true },
    });
    if (!version?.template.enabled || version.template.currentVersionId !== data.templateVersionId)
      return '创作模板已更新，请重新整理方案';
    if (data.action.tool === 'revise_image') {
      const artifact = await db.agentArtifact.findFirst({
        where: { id: data.action.args.artifactId, taskId: row.taskId, userId: row.userId },
      });
      if (
        !artifact?.visualRevisionId ||
        !(await db.visualRevision.findFirst({
          where: {
            id: artifact.visualRevisionId,
            userId: row.userId,
            creation: { deletedAt: null },
          },
        }))
      )
        return '目标成果已删除，请重新选择';
    }
    return null;
  }
  async supersede(tx: Tx, taskId: string, userId: string) {
    await tx.agentActionProposal.updateMany({
      where: { taskId, userId, status: 'PENDING' },
      data: { status: 'STALE' },
    });
    await tx.agentRun.updateMany({
      where: { taskId, userId, status: 'WAITING_APPROVAL' },
      data: { status: 'SUCCEEDED' },
    });
  }
  async decide(
    userId: string,
    sessionId: string,
    taskId: string,
    proposalId: string,
    decision: 'approve' | 'reject',
    body: unknown,
    userMessage?: string,
  ) {
    const q = parse(decisionSchema, body);
    const result = await this.p.db.$transaction(
      async (tx) => {
        await this.p.engine.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        if (!(await tx.agentTask.findFirst({ where: { id: taskId, userId, deletedAt: null } })))
          fail('任务不存在', 404);
        const row = await tx.agentActionProposal.findFirst({
          where: { id: proposalId, taskId, userId },
        });
        if (!row) fail('建议不存在', 404);
        const desired = decision === 'approve' ? 'APPROVED' : 'REJECTED';
        const previous = await tx.agentActionProposal.findUnique({
          where: { userId_decisionKey: { userId, decisionKey: q.idempotencyKey } },
        });
        if (
          previous &&
          (previous.id !== row.id ||
            previous.status !== desired ||
            previous.revision !== q.revision)
        )
          fail('同一请求标识的参数不同', 409);
        if (row.revision !== q.revision) fail('方案已更新，请查看最新版本后再确认', 409);
        if (row.status === desired) return {};
        if (row.status !== 'PENDING') fail('该建议已处理，请查看当前状态', 409);
        const source = await tx.agentRun.findUniqueOrThrow({ where: { id: row.runId } });
        if (source.status !== 'WAITING_APPROVAL') fail('方案正在整理或已停止，请刷新后重试', 409);
        if (decision === 'approve') {
          await requireActiveSubscription(tx, userId);
          await this.p.skills.lockReplay(tx, source);
          const issue = await this.issue(row, tx);
          if (issue) {
            await this.supersede(tx, taskId, userId);
            await this.p.touch(tx, taskId);
            return { error: issue };
          }
          await this.p.skills.guard(tx, source);
          requireAgentMemory(await this.p.memory(userId, tx));
          if (
            await tx.agentRun.count({
              where: { userId, status: { in: ['QUEUED', 'RUNNING', 'WAITING_TOOL'] } },
            })
          )
            fail('已有任务正在处理，请稍后批准', 409);
          if (
            await tx.agentRun.findUnique({
              where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
            })
          )
            fail('请求标识已用于其他操作', 409);
          if (
            (await tx.agentRun.count({
              where: { userId, createdAt: { gt: new Date(Date.now() - 3600000) } },
            })) >= 60
          )
            fail('任务过于频繁，请稍后再试', 429);
          const data = this.content(row),
            id = randomUUID();
          await this.p.engine.references.check(tx, userId, data.materialIds);
          const input = {
            idempotencyKey: q.idempotencyKey,
            message: userMessage ?? '批准方案：' + data.title,
            materialIds: data.materialIds,
            webSearch: false,
            ...(data.action.tool === 'revise_image'
              ? { targetArtifactId: data.action.args.artifactId }
              : {}),
          };
          await tx.agentRun.update({ where: { id: source.id }, data: { status: 'SUCCEEDED' } });
          await tx.agentRun.create({
            data: {
              id,
              userId,
              taskId,
              sessionId,
              configVersionId: source.configVersionId,
              skillSelectionVersion:
                source.skillSelectionVersion === automaticSkillSelectionVersion
                  ? automaticSkillSelectionVersion
                  : 2,
              ...(source.skillCatalog
                ? { skillCatalog: source.skillCatalog as Prisma.InputJsonValue }
                : {}),
              modelSnapshot: await globalModels(tx),
              generationPolicy: await generationPolicy(tx),
              idempotencyKey: q.idempotencyKey,
              payloadHash: createHash('sha256')
                .update(JSON.stringify({ proposalId, revision: row.revision }))
                .digest('hex'),
              encryptedInput: this.p.seal(id, input),
              memoryRevision: source.memoryRevision,
              profileRevision: source.profileRevision,
            },
          });
          const skills = await tx.agentRunSkill.findMany({ where: { runId: source.id } });
          if (skills.length)
            await tx.agentRunSkill.createMany({
              data: skills.map((s) => ({
                runId: id,
                userId,
                skillId: s.skillId,
                skillVersionId: s.skillVersionId,
              })),
            });
          await tx.agentActionProposal.update({
            where: { id: row.id },
            data: { status: desired, approvedRunId: id, decisionKey: q.idempotencyKey },
          });
          await this.p.message(tx, taskId, userId, id + ':user', 'user', input.message);
        } else {
          await tx.agentActionProposal.update({
            where: { id: row.id },
            data: { status: desired, decisionKey: q.idempotencyKey },
          });
          await tx.agentRun.updateMany({
            where: { id: source.id, status: 'WAITING_APPROVAL' },
            data: { status: 'SUCCEEDED' },
          });
          await this.p.message(
            tx,
            taskId,
            userId,
            source.id + ':decision:' + row.id,
            'user',
            userMessage ?? '暂不需要：' + this.content(row).title,
          );
        }
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: 'agent.proposal.' + decision,
            targetType: 'AgentActionProposal',
            targetId: row.id,
            detail: { revision: row.revision },
          },
        });
        await this.p.touch(tx, taskId);
        return {};
      },
      { timeout: 10000 },
    );
    if (result.error) fail(result.error, 409);
    return this.p.detail(userId, taskId);
  }
  async edit(userId: string, sessionId: string, taskId: string, id: string, body: unknown) {
    const q = parse(
      z
        .object({
          revision: z.number().int().positive(),
          direction: z.string().trim().min(1),
        })
        .strict(),
      body,
    );
    const result = await this.p.db.$transaction(
      async (tx) => {
        await this.p.engine.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        const row = await tx.agentActionProposal.findFirst({
          where: { id, userId, taskId, task: { deletedAt: null } },
        });
        if (!row) fail('建议不存在', 404);
        if (row.status !== 'PENDING') fail('该建议已处理', 409);
        const data = this.content(row);
        const limits = (await generationPolicy(tx)).limits;
        if (data.action.tool === 'generate_video') {
          if (data.action.args.tool !== 'prompt') fail('请通过新要求重新整理视频方案');
          checkChars(q.direction, 4000, '视频提示词');
        } else {
          checkChars(
            q.direction,
            data.action.tool === 'generate_image'
              ? limits.imageDescriptionChars
              : limits.imageInstructionChars,
            '方案方向',
          );
        }
        if (row.revision === q.revision + 1 && directionOf(data) === q.direction) return {};
        if (row.revision !== q.revision) fail('方案已更新，请查看最新版本', 409);
        const issue = await this.issue(row, tx);
        if (issue) {
          await this.supersede(tx, taskId, userId);
          await this.p.touch(tx, taskId);
          return { error: issue };
        }
        if (data.action.tool === 'generate_image') data.action.args.description = q.direction;
        else if (data.action.tool === 'revise_image') data.action.args.instruction = q.direction;
        else data.action.args.prompt = q.direction;
        parse(storedSchema, data);
        await tx.agentActionProposal.update({
          where: { id },
          data: {
            encryptedContent: this.p.seal(id + ':proposal', data),
            revision: { increment: 1 },
          },
        });
        await this.p.touch(tx, taskId);
        return {};
      },
      { timeout: 10000 },
    );
    if (result.error) fail(result.error, 409);
    return this.p.detail(userId, taskId);
  }
  async authorized(
    run: AgentRun,
    name: AgentToolName,
    args: unknown,
    db: Tx | typeof this.p.db = this.p.db,
  ) {
    let sourceRunId = run.id;
    if (run.retryStepId) {
      const step = await db.agentStep.findFirst({
        where: {
          id: run.retryStepId,
          userId: run.userId,
          name,
          status: 'FAILED',
          requestId: { not: null },
        },
      });
      if (
        !step ||
        JSON.stringify(this.p.open(step.id, step.encryptedInput)) !== JSON.stringify(args)
      )
        fail('重试目标与原请求不一致', 409);
      sourceRunId = step.runId;
    }
    const row = await db.agentActionProposal.findFirst({
      where: {
        approvedRunId: sourceRunId,
        userId: run.userId,
        taskId: run.taskId,
        status: 'APPROVED',
      },
    });
    if (!row) return !!run.retryStepId;
    const action = this.content(row).action;
    if (action.tool !== name || JSON.stringify(action.args) !== JSON.stringify(args))
      fail('执行内容与批准方案不一致', 409);
    const issue = await this.issue(row, db);
    if (issue) fail(issue, 409);
    return true;
  }
  async verifyRequest(tx: Tx, run: AgentRun, requestId: string) {
    const retry = run.retryStepId
      ? await tx.agentStep.findUniqueOrThrow({ where: { id: run.retryStepId } })
      : null;
    const row = await tx.agentActionProposal.findFirst({
      where: {
        approvedRunId: retry?.runId ?? run.id,
        userId: run.userId,
        taskId: run.taskId,
        status: 'APPROVED',
      },
    });
    if (!row) return;
    const request = await tx.aiRequest.findUniqueOrThrow({ where: { id: requestId } });
    const rates = currentCreditRatesSchema.parse(request.creditRates);
    if (
      request.platformModelId !== row.modelId ||
      rates.kind !== 'image-generation' ||
      parseCredits(rates.creditsPerImage) !== row.quotedCredits
    )
      fail('图片服务或价格已更新，请重新整理方案', 409);
  }
  async views(userId: string, taskId: string): Promise<AgentActionProposalView[]> {
    const rows = await this.p.db.agentActionProposal.findMany({
      where: { userId, taskId },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return Promise.all(
      rows.map(async (row) => {
        const data = this.content(row),
          issue = row.status === 'PENDING' ? await this.issue(row) : null;
        const base = {
          id: row.id,
          runId: row.runId,
          approvedRunId: row.approvedRunId,
          revision: row.revision,
          status: (issue ? 'STALE' : row.status) as AgentActionProposalView['status'],
          title: data.title,
          reason: data.reason,
          direction: directionOf(data),
          materialCount: data.materialIds.length,
          unavailableReason: issue,
        };
        if (data.action.tool === 'generate_video') {
          const { duration, ratio, materialNames, disclaimer } = data.video!;
          return {
            ...base,
            tool: data.action.tool,
            video: {
              tool: data.action.args.tool,
              source: data.action.args.source,
              duration,
              ratio,
              materialNames,
              disclaimer,
              credits: creditsString(row.quotedCredits),
            },
          };
        }
        return {
          ...base,
          tool: data.action.tool,
          size: data.action.args.size,
          usesHotelLogo: !!data.action.args.useHotelLogo,
          creditsPerImage: creditsString(row.quotedCredits),
        };
      }),
    );
  }
}
