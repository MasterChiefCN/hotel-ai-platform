import { generationPolicy, runPolicy, checkChars, checkContent } from '../../generation/src/limits';
import { applyModels, globalModels } from '../../generation/src/settings';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type AgentRun } from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine } from '../../generation/src/engine';
import { VideoTasks } from '../../generation/src/video';
import { VisualFactory } from '../../visual-factory/src/service';
import { BillingError } from '../../billing/src/calendar';
import { lockAccount, requireActiveSubscription } from '../../billing/src/credits';
import { encryptSecret, decryptSecret } from '../../security/src';
import {
  canUseAgentMemory,
  type AgentActionPolicyView,
  type AgentExecutionView,
  type AgentMemoryView,
  type AgentTaskFeedbackView,
  type AgentTaskView,
} from '../../contracts/src/agent';
import type {
  AdminAgentGuestShowcaseResponse,
  PublicAgentSampleView,
  PublicAgentShowcaseResponse,
} from '../../contracts/src/guest';
import { parseAgentGuestShowcase, saveAgentGuestShowcaseSchema } from './guest-showcase';
import { configSchema, defaultConfig, memorySchema, submitSchema } from './config';
import { AgentSearch } from './search';
import { DeepSeekSearchTransport } from './search-transport';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import {
  emptyCreativePreferences,
  missingMemoryFields,
  hotelProfileFacts,
  creativePreferencesList,
  structuredMemorySchema,
} from '../../contracts/src/agent-memory';
import { storedProfileSchema, requireAgentMemory, AgentProfileIncompleteError } from './memory';
import { AgentProposals } from './proposals';
import { approvalReply } from './image-intent';
import { AgentSkills, automaticSkillSelectionVersion } from './skills';
import { AgentKnowledge } from './knowledge';
import { AgentTaskState } from './task-state';
import { Ota } from '../../ota/src/service';
import { AgentBusinessTools } from './business-tools';
import { summarizeStep } from './step-summary';
import { creditsString } from '../../contracts/src/credits';
import type { AgentStarterSettings } from '../../contracts/src/agent-starters';
import {
  agentStarterCardsSchema,
  agentStarterSettingsSchema,
  defaultAgentStarters,
  validStarterImages,
} from './starters';

type Tx = Prisma.TransactionClient;
export const activeStates = ['QUEUED', 'RUNNING', 'WAITING_TOOL'];
const executionLabels: Record<string, string> = {
  planner: '整理任务',
  load_skill: '加载业务技能',
  update_task_plan: '更新任务计划',
  finish_run: '整理交付结果',
  read_profile: '读取酒店资料',
  find_materials: '查找素材',
  read_creation: '读取创作版本',
  generate_image: '制作配图',
  revise_image: '调整图片',
  generate_video: '生成视频',
  get_job_result: '查询生成结果',
  update_profile: '更新酒店资料',
  update_preferences: '更新创作偏好',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
  understand_material: '识别素材内容',
  analyze_ota: '分析 OTA 业务',
  read_ota: '读取 OTA 版本',
  render_ota: '排版 OTA 长图',
  propose_action: '整理创作建议',
};

function executionView(
  run: Pick<AgentRun, 'status' | 'createdAt' | 'updatedAt'>,
  steps: { name: string; status: string; detail?: string }[],
): AgentExecutionView {
  const visible = steps.filter((step) => !(step.name === 'planner' && step.status === 'SUCCEEDED'));
  const current = visible.find(
    (step) => !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(step.status),
  );
  const terminal = !activeStates.includes(run.status);
  const phase: AgentExecutionView['phase'] =
    run.status === 'QUEUED'
      ? 'preparing'
      : run.status === 'WAITING_APPROVAL'
        ? 'approval'
        : run.status === 'WAITING_INPUT'
          ? 'input'
          : run.status === 'RECONCILIATION'
            ? 'reconciliation'
            : run.status === 'SUCCEEDED'
              ? 'done'
              : run.status === 'PARTIAL'
                ? 'partial'
                : run.status === 'FAILED'
                  ? 'failed'
                  : run.status === 'STOPPED'
                    ? 'stopped'
                    : run.status === 'WAITING_TOOL'
                      ? 'waiting'
                      : current?.name === 'planner'
                        ? 'planning'
                        : 'working';
  const title =
    phase === 'preparing'
      ? '准备执行'
      : phase === 'planning'
        ? '正在规划任务'
        : phase === 'working'
          ? (executionLabels[current?.name ?? ''] ?? '正在处理任务')
          : phase === 'waiting'
            ? '等待外部结果'
            : phase === 'approval'
              ? '等待你的确认'
              : phase === 'input'
                ? '等待补充信息'
                : phase === 'reconciliation'
                  ? '等待结果核对'
                  : phase === 'done'
                    ? '任务已完成'
                    : phase === 'partial'
                      ? '部分交付已完成'
                      : phase === 'failed'
                        ? '任务执行失败'
                        : '任务已停止';
  const elapsedMs = Math.max(
    0,
    (terminal ? run.updatedAt : new Date()).getTime() - run.createdAt.getTime(),
  );
  return {
    phase,
    title,
    ...(current?.detail ? { detail: current.detail } : {}),
    completedSteps: visible.filter((step) => step.status === 'SUCCEEDED').length,
    totalSteps: visible.length,
    elapsedMs,
  };
}

const automaticTools = [
  'read_profile',
  'find_materials',
  'read_creation',
  'web_search',
  'read_webpage',
];
const approvalTools = ['generate_image', 'revise_image', 'generate_video'];
const intentTools = ['update_profile', 'update_preferences', 'render_ota'];

function actionPolicy(config: { tools: string[]; enabled: boolean }): AgentActionPolicyView {
  const enabled = new Set(config.enabled ? config.tools : []);
  return {
    automatic: automaticTools.filter((name) => enabled.has(name)),
    requiresApproval: approvalTools.filter((name) => enabled.has(name)),
    requiresIntent: intentTools.filter((name) => enabled.has(name)),
    unavailable: [...new Set([...automaticTools, ...approvalTools, ...intentTools])].filter(
      (name) => !enabled.has(name),
    ),
  };
}
export function fail(message: string, status = 400): never {
  throw new BillingError(status, message);
}
export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const p = schema.safeParse(body);
  if (!p.success) fail('助手参数无效，请检查输入');
  return p.data;
}
export class AgentPlatform {
  readonly video: VideoTasks;
  readonly skills: AgentSkills;
  readonly knowledge: AgentKnowledge;
  readonly taskState: AgentTaskState;
  readonly ota: Ota;
  readonly business: AgentBusinessTools;
  readonly visual: VisualFactory;
  readonly search: AgentSearch;
  readonly proposals: AgentProposals;
  constructor(
    readonly engine: GenerationEngine,
    searchTransport?: DeepSeekSearchTransport,
  ) {
    this.visual = new VisualFactory(engine);
    this.search = new AgentSearch(this, searchTransport);
    this.proposals = new AgentProposals(this);
    this.video = new VideoTasks(engine);
    this.skills = new AgentSkills(this);
    this.knowledge = new AgentKnowledge(this);
    this.taskState = new AgentTaskState(this);
    this.ota = new Ota(engine);
    this.business = new AgentBusinessTools(this);
  }
  get db() {
    return this.engine.db;
  }
  seal(id: string, value: unknown) {
    return encryptSecret(
      JSON.stringify(value),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'agent:' + id + ':v1',
    );
  }
  open<T>(id: string, value: string): T {
    return JSON.parse(
      decryptSecret(value, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'agent:' + id + ':v1'),
    ) as T;
  }
  async touch(tx: Tx, taskId: string) {
    await tx.agentTask.update({
      where: { id: taskId },
      data: { revision: { increment: 1 }, updatedAt: new Date() },
    });
  }
  async memory(userId: string, db: Tx | typeof this.db = this.db): Promise<AgentMemoryView> {
    const m = await db.agentMemory.findUnique({ where: { userId } });
    const facts = m?.encryptedFacts
      ? z
          .string()
          .parse(
            JSON.parse(
              decryptSecret(
                m.encryptedFacts,
                this.engine.env.CHANNEL_ENCRYPTION_KEY,
                'agent:facts:' + userId + ':v1',
              ),
            ),
          )
      : '';
    const profile = m?.encryptedProfile
      ? storedProfileSchema.parse(this.open('profile:' + userId, m.encryptedProfile))
      : null;
    const preferences = m
      ? z.array(z.string()).parse(this.open('memory:' + userId, m.encryptedPreferences))
      : [];
    const creativePreferences = profile?.creativePreferences ?? emptyCreativePreferences();
    const missingFields = missingMemoryFields(profile?.hotelProfile ?? null, creativePreferences);
    const ready = profile?.confirmed === true && missingFields.length === 0;
    const onboardingSkipped = profile?.onboardingSkipped === true;
    return {
      facts,
      logoMaterialId: m?.logoMaterialId ?? null,
      profileRevision: m?.profileRevision ?? 0,
      preferences,
      revision: m?.revision ?? 0,
      onboardingDismissed: ready || onboardingSkipped,
      onboardingSkipped,
      schemaVersion: profile?.schemaVersion ?? null,
      hotelProfile: profile?.hotelProfile ?? null,
      creativePreferences,
      readiness: ready ? 'READY' : profile?.hotelProfile ? 'DRAFT' : 'NEEDS_SETUP',
      missingFields,
      legacyFacts: profile?.legacyFacts ?? facts,
      legacyPreferences: profile?.legacyPreferences ?? preferences,
      updatedAt: m?.updatedAt.toISOString() ?? null,
    };
  }
  async skipMemoryOnboarding(userId: string, sessionId: string, body: unknown) {
    const { revision } = parse(z.object({ revision: z.number().int().min(0) }).strict(), body);
    return this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const memory = await this.memory(userId, tx);
      if (canUseAgentMemory(memory)) return memory;
      if (revision !== memory.revision) fail('资料已更新，请重新读取后修改', 409);

      const encryptedProfile = this.seal('profile:' + userId, {
        schemaVersion: 2,
        hotelProfile: memory.hotelProfile,
        creativePreferences: memory.creativePreferences,
        confirmed: false,
        onboardingSkipped: true,
        legacyFacts: memory.legacyFacts,
        legacyPreferences: memory.legacyPreferences,
      } satisfies z.infer<typeof storedProfileSchema>);
      await tx.agentMemory.upsert({
        where: { userId },
        create: {
          userId,
          encryptedProfile,
          encryptedPreferences: this.seal('memory:' + userId, []),
        },
        update: { encryptedProfile, revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.onboarding.skipped',
          targetType: 'User',
          targetId: userId,
          detail: {},
        },
      });
      return this.memory(userId, tx);
    });
  }
  async saveMemory(userId: string, sessionId: string, body: unknown, sourceRunId?: string) {
    const q = parse(memorySchema, body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const m = await this.memory(userId, tx);
      const startChat = q.saveMode === 'draft-and-skip';
      if (
        m.profileRevision !== q.profileRevision ||
        m.revision !== q.revision ||
        (startChat && canUseAgentMemory(m))
      )
        fail('资料已更新，请重新读取后修改', 409);
      const clear = q.saveMode === 'clear';
      if (!clear)
        checkContent(
          [q.facts, q.preferences, q.hotelProfile, q.creativePreferences],
          (sourceRunId
            ? runPolicy(await tx.agentRun.findUniqueOrThrow({ where: { id: sourceRunId } }))
            : await generationPolicy(tx)
          ).limits.textInputChars,
          '酒店资料与偏好',
        );
      let profile: z.infer<typeof storedProfileSchema> | null = null;
      let facts = clear ? '' : q.facts;
      let preferences = clear ? [] : q.preferences;
      if (!clear && q.schemaVersion === 2 && q.hotelProfile && q.creativePreferences) {
        const validated = structuredMemorySchema.safeParse(q);
        if (!validated.success) fail(validated.error.issues[0]!.message);
        const missing = missingMemoryFields(
          validated.data.hotelProfile,
          validated.data.creativePreferences,
        );
        const mode = q.saveMode ?? (m.readiness === 'READY' ? 'complete' : 'draft');
        if (mode === 'complete' && missing.length) throw new AgentProfileIncompleteError(missing);
        profile = {
          schemaVersion: 2,
          ...validated.data,
          confirmed: mode === 'complete',
          onboardingSkipped: m.onboardingSkipped || startChat || undefined,
          legacyFacts: sourceRunId ? (q.legacyFacts ?? m.legacyFacts) : m.legacyFacts,
          legacyPreferences: sourceRunId
            ? (q.legacyPreferences ?? m.legacyPreferences)
            : m.legacyPreferences,
        };
        facts = hotelProfileFacts(validated.data.hotelProfile);
        preferences = creativePreferencesList(profile.creativePreferences);
      }
      checkChars(
        facts,
        (sourceRunId
          ? runPolicy(await tx.agentRun.findUniqueOrThrow({ where: { id: sourceRunId } }))
          : await generationPolicy(tx)
        ).limits.textInputChars,
        '酒店资料合计',
      );
      const logoMaterialId = clear ? null : q.logoMaterialId;
      if (q.saveMode === 'complete' && !profile)
        throw new AgentProfileIncompleteError(
          missingMemoryFields(
            q.hotelProfile ?? null,
            q.creativePreferences ?? emptyCreativePreferences(),
          ),
        );
      if (startChat && (!profile || sourceRunId)) fail('请通过资料引导保存草稿并开始聊天');
      if (!profile && m.onboardingSkipped)
        profile = {
          schemaVersion: 2,
          hotelProfile: null,
          creativePreferences: emptyCreativePreferences(),
          confirmed: false,
          onboardingSkipped: true,
          legacyFacts: facts,
          legacyPreferences: preferences,
        };
      if (logoMaterialId && logoMaterialId !== m.logoMaterialId) {
        // Serialize selection with deletion; a saved Logo is a reference, not a new file.
        await this.engine.materials.lock(tx, userId);
        await this.engine.materials.check(tx, userId, [logoMaterialId]);
      }
      if (sourceRunId) {
        const r = await tx.agentRun.findFirst({
          where: { id: sourceRunId, userId, stopRequested: false, task: { deletedAt: null } },
        });
        if (!r || r.profileRevision !== q.profileRevision || r.memoryRevision !== q.revision)
          fail('资料已变化，请继续输入新要求', 409);
      }
      const encryptedFacts = encryptSecret(
        JSON.stringify(facts),
        this.engine.env.CHANNEL_ENCRYPTION_KEY,
        'agent:facts:' + userId + ':v1',
      );
      // Preserve the existing facts revision on preference-only/onboarding edits.
      const changed = m.facts !== facts;
      const profileRevision = q.profileRevision + (changed ? 1 : 0);
      const encryptedProfile = profile ? this.seal('profile:' + userId, profile) : null;
      await tx.agentMemory.upsert({
        where: { userId },
        create: {
          userId,
          logoMaterialId,
          encryptedProfile,
          encryptedFacts,
          profileRevision,
          encryptedPreferences: this.seal('memory:' + userId, preferences),
          onboardingDismissed: !!profile?.confirmed,
        },
        update: {
          encryptedFacts,
          logoMaterialId,
          encryptedProfile,
          profileRevision,
          encryptedPreferences: this.seal('memory:' + userId, preferences),
          onboardingDismissed: !!profile?.confirmed,
          revision: { increment: 1 },
        },
      });
      if (sourceRunId)
        await tx.agentRun.update({
          where: { id: sourceRunId },
          data: {
            memoryRevision: q.revision + 1,
            profileRevision,
          },
        });
      // A direct user edit invalidates the active model's old memory snapshot.
      if (!sourceRunId)
        await tx.agentRun.updateMany({
          where: { userId, status: { in: activeStates } },
          data: { stopRequested: true, errorCode: 'MEMORY_CHANGED' },
        });
      const waitingProposals = await tx.agentActionProposal.findMany({
        where: { userId, status: 'PENDING' },
        select: { taskId: true },
      });
      for (const pending of waitingProposals) {
        await this.proposals.supersede(tx, pending.taskId, userId);
        await this.touch(tx, pending.taskId);
      }
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.memory.updated',
          targetType: 'User',
          targetId: userId,
          detail: {
            profileChanged: changed,
            logoChanged: m.logoMaterialId !== logoMaterialId,
            preferenceCount: preferences.length,
            source: sourceRunId ? 'conversation' : 'form',
            runId: sourceRunId ?? null,
            ...(startChat ? { onboardingSkipped: true } : {}),
          },
        },
      });
    });
    return this.memory(userId);
  }
  async settings() {
    return this.db.agentSettings.findUnique({ where: { id: 'default' } });
  }
  async starterSettings(): Promise<AgentStarterSettings> {
    const settings = await this.db.agentSettings.findUnique({
      where: { id: 'default' },
      select: { starterCards: true, starterRevision: true },
    });
    return {
      revision: settings?.starterRevision ?? 0,
      cards:
        settings?.starterCards == null
          ? defaultAgentStarters
          : agentStarterCardsSchema.parse(settings.starterCards),
    };
  }
  async saveStarterSettings(
    userId: string,
    sessionId: string,
    body: unknown,
  ): Promise<AgentStarterSettings> {
    const { revision, cards } = parse(agentStarterSettingsSchema, body);
    if (!(await validStarterImages(cards))) fail('卡片配图无效，请重新上传');
    return this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await lockAccount(tx, userId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(715022)`;
      const settings = await tx.agentSettings.findUnique({
        where: { id: 'default' },
        select: { starterRevision: true },
      });
      if ((settings?.starterRevision ?? 0) !== revision) fail('快捷卡片已更新，请刷新列表', 409);
      const starterRevision = revision + 1;
      await tx.agentSettings.upsert({
        where: { id: 'default' },
        create: {
          id: 'default',
          draft: { ...defaultConfig },
          starterCards: cards,
          starterRevision,
        },
        update: { starterCards: cards, starterRevision },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.starters.saved',
          targetType: 'AgentSettings',
          targetId: 'default',
          detail: { revision: starterRevision, count: cards.length },
        },
      });
      return { revision: starterRevision, cards };
    });
  }
  runConfig(run: { modelSnapshot: unknown }, value: unknown) {
    const config = configSchema.parse(value);
    return run.modelSnapshot ? applyModels(config, run.modelSnapshot) : config;
  }
  async published(db: Tx | typeof this.db = this.db) {
    const s = await db.agentSettings.findUnique({ where: { id: 'default' } });
    const v = s?.currentVersionId
      ? await db.agentConfigVersion.findUnique({ where: { id: s.currentVersionId } })
      : null;
    return v
      ? { id: v.id, config: applyModels(configSchema.parse(v.config), await globalModels(db)) }
      : null;
  }
  async catalog() {
    const [v, models, search] = await Promise.all([
      this.published(),
      this.engine.models(),
      this.search.current(),
    ]);
    return {
      enabled: !!v?.config.enabled,
      actionPolicy: actionPolicy(v?.config ?? { enabled: false, tools: [] }),
      plannerReferenceLimit:
        models.find((m) => m.id === v?.config.plannerModelId)?.maxReferenceImages ?? 0,
      imageReferenceLimit:
        models.find((m) => m.id === v?.config.imageModelId)?.maxReferenceImages ?? null,
      searchEnabled:
        !!v?.config.enabled &&
        !!v.config.tools.includes('web_search') &&
        !!search?.config.enabled &&
        !!search.version.encryptedApiKey,
      ready:
        !!v?.config.enabled &&
        models.some((m) => m.id === v.config.plannerModelId && m.kind === 'text'),
    };
  }
  async admin() {
    const s = await this.settings();
    const [published, models] = await Promise.all([
      s?.currentVersionId
        ? this.db.agentConfigVersion.findUnique({
            where: { id: s.currentVersionId },
            select: { config: true },
          })
        : null,
      this.engine.models(),
    ]);
    return {
      revision: s?.revision ?? 0,
      draft: s ? configSchema.parse(s.draft) : defaultConfig,
      published: published ? configSchema.parse(published.config) : null,
      models,
    };
  }
  async saveSettings(userId: string, sessionId: string, body: unknown, publish = false) {
    const q = parse(
      z.object({ revision: z.number().int().min(0), config: configSchema }).strict(),
      body,
    );
    const models = await this.engine.models();
    q.config = configSchema.parse(applyModels(q.config, await globalModels(this.db)));
    for (const [id, kind] of [
      [q.config.plannerModelId, 'text'],
      [q.config.imageModelId, 'image-generation'],
    ] as const)
      if (id && !models.some((m) => m.id === id && m.kind === kind))
        fail('模型未启用、无路由或价格无效');
    if (publish && q.config.enabled && !q.config.plannerModelId)
      fail('请先在渠道与模型设置全平台文本模型，并确认支持工具调用');
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await lockAccount(tx, userId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(715022)`;
      const s = await tx.agentSettings.findUnique({ where: { id: 'default' } });
      checkChars(
        q.config.instructions,
        (await generationPolicy(tx)).limits.systemPromptChars,
        '助手系统提示词',
      );
      if ((s?.revision ?? 0) !== q.revision) fail('助手配置已更新，请刷新', 409);
      let versionId = s?.currentVersionId;
      if (publish) {
        const v = await tx.agentConfigVersion.create({
          data: {
            version: (await tx.agentConfigVersion.count()) + 1,
            config: q.config as unknown as Prisma.InputJsonValue,
          },
        });
        versionId = v.id;
      }
      await tx.agentSettings.upsert({
        where: { id: 'default' },
        create: {
          draft: q.config as unknown as Prisma.InputJsonValue,
          currentVersionId: versionId,
        },
        update: {
          draft: q.config as unknown as Prisma.InputJsonValue,
          revision: { increment: 1 },
          currentVersionId: versionId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: publish ? 'agent.config.published' : 'agent.config.saved',
          targetType: 'AgentSettings',
          targetId: 'default',
          detail: { enabled: q.config.enabled },
        },
      });
    });
    return this.admin();
  }
  async message(
    tx: Tx,
    taskId: string,
    userId: string,
    key: string,
    role: string,
    content: string,
  ) {
    const id = randomUUID();
    await tx.agentMessage.upsert({
      where: { taskId_key: { taskId, key } },
      create: {
        id,
        taskId,
        userId,
        key,
        role,
        encryptedContent: this.seal(id, content),
      },
      update: {},
    });
    await this.touch(tx, taskId);
  }
  async retry(userId: string, sessionId: string, taskId: string, body: unknown) {
    requireAgentMemory(await this.memory(userId));
    const q = parse(
      z.object({ runId: z.uuid(), idempotencyKey: submitSchema.shape.idempotencyKey }).strict(),
      body,
    );
    const source = await this.db.agentRun.findFirst({
      where: {
        id: q.runId,
        userId,
        taskId,
        task: { deletedAt: null },
        status: { in: ['FAILED', 'PARTIAL', 'STOPPED'] },
      },
      include: {
        steps: {
          where: { status: 'FAILED', requestId: { not: null }, name: { not: 'generate_video' } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!source || !source.steps.length) fail('没有可重试的失败调用', 409);
    await this.skills.assertReusable(source);
    const step = source.steps[0]!;
    if ((await this.engine.view(step.requestId!, userId)).status !== 'FAILED')
      fail('原请求尚未失败', 409);
    const input = submitSchema.parse(this.open(source.id, source.encryptedInput));
    return this.submit(
      userId,
      sessionId,
      { ...input, idempotencyKey: q.idempotencyKey },
      taskId,
      step.name === 'planner' ? undefined : step.id,
      source.id,
    );
  }
  async submit(
    userId: string,
    sessionId: string,
    body: unknown,
    taskId?: string,
    retryStepId?: string,
    retryRunId?: string,
  ) {
    const q = parse(submitSchema, body);
    const decision =
      !retryRunId && taskId && !q.materialIds.length ? approvalReply(q.message) : null;
    if (decision && taskId) {
      const previous = await this.db.agentActionProposal.findUnique({
        where: { userId_decisionKey: { userId, decisionKey: q.idempotencyKey } },
      });
      const candidate =
        previous?.taskId === taskId
          ? previous
          : await this.db.agentActionProposal.findFirst({
              where: { userId, taskId, status: 'PENDING' },
            });
      if (candidate && q.targetArtifactId) {
        const action = this.proposals.content(candidate).action;
        if (
          (action.tool !== 'revise_image' && action.tool !== 'generate_video') ||
          action.args.artifactId !== q.targetArtifactId
        )
          fail('当前选中成果与建议不同，请在建议卡中确认或先明确调整目标', 409);
      }
      if (candidate)
        return this.proposals.decide(
          userId,
          sessionId,
          taskId,
          candidate.id,
          decision,
          { revision: candidate.revision, idempotencyKey: q.idempotencyKey },
          q.message,
        );
    }
    const { webSearch, skillMode, ...legacyPayload } = q,
      hash = createHash('sha256')
        .update(
          JSON.stringify({
            taskId: taskId ?? null,
            ...legacyPayload,
            ...(webSearch ? { webSearch: true } : {}),
            ...(skillMode === 'auto' ? { skillMode } : {}),
            ...(retryStepId ? { retryStepId } : {}),
            ...(retryRunId ? { retryRunId } : {}),
          }),
        )
        .digest('hex');
    const id = await this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        const old = await tx.agentRun.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: q.idempotencyKey } },
        });
        if (old) {
          if (old.payloadHash !== hash) fail('同一请求标识的参数不同', 409);
          const t = await tx.agentTask.findFirst({
            where: { id: old.taskId, userId, deletedAt: null },
          });
          if (!t) fail('任务已删除', 404);
          return old.taskId;
        }
        checkChars(q.message, (await generationPolicy(tx)).limits.textInputChars, '消息');
        const memory = await this.memory(userId, tx);
        requireAgentMemory(memory);
        await requireActiveSubscription(tx, userId);
        const published = await this.published(tx);
        if (!published?.config.enabled || !published.config.plannerModelId)
          fail('智能助手尚未配置启用', 409);
        const search = q.webSearch ? await this.search.current(tx) : null;
        if (
          q.webSearch &&
          (!published.config.tools.includes('web_search') ||
            !search?.config.enabled ||
            !search.version.encryptedApiKey)
        )
          fail('联网搜索尚未启用', 409);
        const active = await tx.agentRun.findFirst({
          where: { userId, status: { in: activeStates } },
        });
        if (active && retryRunId) fail('已有任务正在处理，请等待当前任务结束', 409);
        if (active && active.taskId !== taskId) fail('已有任务正在处理，请先完成或停止', 409);
        if (
          taskId &&
          !(await tx.agentTask.findFirst({ where: { id: taskId, userId, deletedAt: null } }))
        )
          fail('任务不存在', 404);
        if (
          q.targetArtifactId &&
          !(await tx.agentArtifact.findFirst({
            where: { id: q.targetArtifactId, userId, taskId: taskId ?? '' },
          }))
        )
          fail('请选择本任务的成果', 404);
        if (
          (await tx.agentRun.count({
            where: { userId, createdAt: { gt: new Date(Date.now() - 3600000) } },
          })) >= 60
        )
          fail('任务过于频繁，请稍后再试', 429);
        await this.engine.references.check(tx, userId, q.materialIds);
        if (taskId && !retryRunId) await this.proposals.supersede(tx, taskId, userId);
        const tid = taskId ?? randomUUID(),
          rid = randomUUID();
        let inheritedContext: string | undefined;
        let inheritedSkillCatalog: Prisma.InputJsonValue | undefined;
        let skillSelectionVersion = skillMode === 'auto' ? automaticSkillSelectionVersion : 2;
        const inheritedSkills = retryRunId
          ? await tx.agentRunSkill.findMany({ where: { runId: retryRunId, userId } })
          : [];
        if (retryRunId) {
          const source = await tx.agentRun.findFirstOrThrow({
            where: { id: retryRunId, userId, taskId: tid },
          });
          await this.skills.lockReplay(tx, source);
          await this.skills.guard(tx, source);
          skillSelectionVersion =
            source.skillSelectionVersion === automaticSkillSelectionVersion
              ? automaticSkillSelectionVersion
              : 2;
          if (source.skillCatalog)
            inheritedSkillCatalog = source.skillCatalog as Prisma.InputJsonValue;
        }
        if (retryRunId && !retryStepId) {
          const source = await tx.agentRun.findFirstOrThrow({
            where: { id: retryRunId, userId, taskId: tid },
          });
          if (
            source.memoryRevision !== memory.revision ||
            source.profileRevision !== memory.profileRevision
          )
            fail('资料已更新，请发送新的要求继续', 409);
          if (source.encryptedContext) {
            const messages = this.open<AgentMessage[]>(
              source.id + ':context',
              source.encryptedContext,
            );
            const last = messages.at(-1);
            if (last?.role === 'assistant' && last.stopReason === 'error') messages.pop();
            inheritedContext = this.seal(rid + ':context', messages);
          } else if (
            await tx.agentStep.count({
              where: { runId: source.id, status: 'SUCCEEDED', name: { not: 'planner' } },
            })
          )
            fail('无法恢复原规划上下文，请发送新的要求继续', 409);
        }
        if (!taskId)
          await tx.agentTask.create({ data: { id: tid, userId, title: q.message.slice(0, 60) } });
        await tx.agentRun.create({
          data: {
            id: rid,
            userId,
            taskId: tid,
            sessionId,
            configVersionId: published.id,
            skillSelectionVersion,
            skillCatalog:
              inheritedSkillCatalog ??
              ((await (skillSelectionVersion === automaticSkillSelectionVersion
                ? this.skills.automaticCatalog(tx, q.message, published.config)
                : this.skills.catalog(
                    tx,
                    q.skillIds ?? [],
                    published.config,
                  ))) as unknown as Prisma.InputJsonValue),
            generationPolicy: await generationPolicy(tx),
            modelSnapshot: {
              textModelId: published.config.plannerModelId,
              imageModelId: published.config.imageModelId,
            },
            searchVersionId: search?.version.id,
            idempotencyKey: q.idempotencyKey,
            payloadHash: hash,
            status: active ? 'FOLLOWUP' : 'QUEUED',
            encryptedInput: this.seal(rid, q),
            memoryRevision: memory.revision,
            profileRevision: memory.profileRevision,
            retryStepId,
            encryptedContext: inheritedContext,
          },
        });
        if (inheritedSkills.length)
          await tx.agentRunSkill.createMany({
            data: inheritedSkills.map((s) => ({
              runId: rid,
              userId,
              skillId: s.skillId,
              skillVersionId: s.skillVersionId,
            })),
          });
        await this.message(tx, tid, userId, rid + ':user', 'user', q.message);
        if (retryRunId)
          await tx.auditLog.create({
            data: {
              actorId: userId,
              action: 'agent.retried',
              targetType: 'AgentRun',
              targetId: rid,
              detail: { sourceRunId: retryRunId, sourceStepId: retryStepId ?? null },
            },
          });
        return tid;
      },
      { timeout: 10000 },
    );
    return this.detail(userId, id);
  }
  async list(userId: string, page = 1, search = '') {
    const keyword = search.trim();
    const where: Prisma.AgentTaskWhereInput = {
      userId,
      deletedAt: null,
      ...(keyword ? { title: { contains: keyword, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.agentTask.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * 12,
        take: 12,
        include: { runs: { orderBy: { createdAt: 'desc' }, take: 1 } },
      }),
      this.db.agentTask.count({ where }),
    ]);
    return {
      page,
      total,
      items: items.map((t) => ({
        id: t.id,
        title: t.title,
        updatedAt: t.updatedAt.toISOString(),
        status: t.runs[0]?.status ?? 'SUCCEEDED',
      })),
    };
  }
  async artifact(userId: string, taskId: string, id: string) {
    const a = await this.db.agentArtifact.findFirst({ where: { id, userId, taskId } });
    if (!a) fail('成果不存在', 404);
    return a;
  }
  async detail(userId: string, id: string): Promise<AgentTaskView> {
    const t = await this.db.agentTask.findFirst({
      where: { id, userId, deletedAt: null },
      include: {
        messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 200 },
        feedback: true,
        runs: {
          orderBy: { createdAt: 'desc' },
          take: 30,
          include: { steps: { orderBy: { createdAt: 'asc' } } },
        },
      },
    });
    if (!t) fail('任务不存在', 404);
    const runMaterialIds = new Map<string, string[]>();
    const allMaterialIds: string[] = [];
    for (const r of t.runs) {
      try {
        const parsed = this.open<{ materialIds?: unknown }>(r.id, r.encryptedInput);
        const ids = Array.isArray(parsed.materialIds)
          ? parsed.materialIds.filter((v): v is string => typeof v === 'string')
          : [];
        if (ids.length) {
          runMaterialIds.set(r.id, ids);
          allMaterialIds.push(...ids);
        }
      } catch {
        /* Preserve detail readability if legacy input cannot be decoded. */
      }
    }
    const [rows, previewMap, loadedSkills, sources, proposals, plan, otaResults] =
      await Promise.all([
        this.db.agentArtifact.findMany({
          where: { taskId: id, userId },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
        this.engine.materials.previews(userId, allMaterialIds),
        this.db.agentRunSkill.findMany({
          where: { userId, runId: { in: t.runs.map((r) => r.id) } },
        }),
        this.search.sources(userId, id),
        this.proposals.views(userId, id),
        this.taskState.read(userId, id),
        this.business.views(userId, id),
      ]);
    const artifacts = await Promise.all(
      rows.map(async (a) => {
        let visual = null,
          visualCreationId = null;
        if (a.visualRevisionId) {
          const r = await this.db.visualRevision.findFirst({
            where: { id: a.visualRevisionId, userId, creation: { deletedAt: null } },
          });
          if (r) {
            const w = await this.visual.detail(userId, r.creationId);
            visual = w.revisions.find((v) => v.id === r.id) ?? null;
            visualCreationId = r.creationId;
          }
        }
        return {
          id: a.id,
          runId: a.runId,
          visual,
          visualCreationId,
        };
      }),
    );
    const open = <T>(key: string, value: string) => this.open<T>(key, value);
    return {
      id: t.id,
      title: t.title,
      revision: t.revision,
      updatedAt: t.updatedAt.toISOString(),
      sources,
      proposals,
      videos: t.runs.flatMap((run) =>
        run.steps.flatMap((step) =>
          step.name === 'generate_video' && step.requestId
            ? [{ id: step.requestId, runId: run.id }]
            : [],
        ),
      ),
      feedback: t.feedback
        ? {
            rating: t.feedback.rating as AgentTaskFeedbackView['rating'],
            reason: (t.feedback.reason as AgentTaskFeedbackView['reason']) ?? null,
            comment: t.feedback.comment,
            createdAt: t.feedback.createdAt.toISOString(),
          }
        : null,
      plan,
      otaResults,
      messages: t.messages.map((m) => ({
        id: m.id,
        runId: t.runs.find((run) => m.key.startsWith(run.id + ':'))?.id ?? null,
        role: m.role,
        content: this.open<string>(m.id, m.encryptedContent),
        createdAt: m.createdAt.toISOString(),
      })),
      runs: t.runs.map((r) => {
        const steps = r.steps.map((s) => ({
          id: s.id,
          name: s.name,
          status: s.status,
          requestId: s.requestId,
          errorCode: s.errorCode,
          preview: s.encryptedPreview
            ? this.open<string>(s.id + ':preview', s.encryptedPreview)
            : '',
          ...summarizeStep(s, open, sources),
        }));
        const materialIds = runMaterialIds.get(r.id) ?? [];
        const attachments = materialIds.map(
          (mid) =>
            previewMap.get(mid) ?? {
              id: mid,
              name: '原素材已删除',
              width: 0,
              height: 0,
              available: false,
              thumbnailUrl: null,
            },
        );
        return {
          id: r.id,
          status: r.status,
          execution: executionView(r, steps),
          attachments,
          canRetry:
            !r.skillContextPurged &&
            ['FAILED', 'PARTIAL', 'STOPPED'].includes(r.status) &&
            r.steps.some(
              (s) => s.name !== 'generate_video' && s.status === 'FAILED' && !!s.requestId,
            ),
          skills: this.skills.manifest(r).map((s) => ({
            id: s.id,
            name: s.name,
            loaded: loadedSkills.some((v) => v.runId === r.id && v.skillId === s.id),
            ...this.skills.explanation(r, s),
          })),
          stopRequested: r.stopRequested,
          errorCode: r.errorCode,
          createdAt: r.createdAt.toISOString(),
          steps,
        };
      }),
      artifacts,
    };
  }
  async feedback(userId: string, sessionId: string, taskId: string, body: unknown) {
    const q = parse(
      z
        .object({
          rating: z.enum(['helpful', 'not_helpful']),
          reason: z
            .enum(['FACTUAL_ERROR', 'STYLE_MISMATCH', 'INCOMPLETE', 'WRONG_SKILL', 'OTHER'])
            .nullable()
            .optional(),
          comment: z.string().trim().max(500).nullable().optional(),
        })
        .strict(),
      body,
    );
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      const task = await tx.agentTask.findFirst({
        where: { id: taskId, userId, deletedAt: null },
        include: { runs: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      if (!task) fail('任务不存在', 404);
      if (!task.runs[0] || activeStates.includes(task.runs[0].status))
        fail('任务完成后才能提交反馈', 409);
      await tx.agentTaskFeedback.upsert({
        where: { taskId },
        create: {
          taskId,
          userId,
          rating: q.rating,
          reason: q.reason ?? null,
          comment: q.comment ?? null,
        },
        update: {
          rating: q.rating,
          reason: q.reason ?? null,
          comment: q.comment ?? null,
        },
      });
    });
    return this.detail(userId, taskId);
  }
  async change(
    userId: string,
    sessionId: string,
    id: string,
    action: 'stop' | 'delete' | 'rename',
    body?: unknown,
  ) {
    const title =
      action === 'rename'
        ? parse(z.object({ title: z.string().trim().min(1).max(120) }).strict(), body).title
        : null;
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const t = await tx.agentTask.findFirst({ where: { id, userId, deletedAt: null } });
      if (!t) fail('任务不存在', 404);
      if (action !== 'rename') {
        await tx.agentActionProposal.updateMany({
          where: { taskId: id, userId, status: 'PENDING' },
          data: { status: 'STALE' },
        });
        await tx.agentRun.updateMany({
          where: {
            taskId: id,
            userId,
            status: { in: [...activeStates, 'FOLLOWUP', 'RECONCILIATION', 'WAITING_APPROVAL'] },
          },
          data: { stopRequested: true, status: 'STOPPED' },
        });
        await tx.agentRun.updateMany({
          where: { taskId: id, userId, status: 'FOLLOWUP' },
          data: { status: 'STOPPED' },
        });
      }
      await tx.agentTask.update({
        where: { id },
        data: {
          ...(title ? { title } : {}),
          ...(action === 'delete' ? { deletedAt: new Date() } : {}),
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.task.' + action,
          targetType: 'AgentTask',
          targetId: id,
          detail: {},
        },
      });
    });
    return {
      message:
        action === 'stop'
          ? '已停止后续步骤'
          : action === 'delete'
            ? '任务记录已删除'
            : '名称已保存',
    };
  }
  async guard(tx: Tx, run: AgentRun, lease: string) {
    const r = await tx.agentRun.findFirst({
      where: {
        id: run.id,
        userId: run.userId,
        leaseToken: lease,
        stopRequested: false,
        task: { deletedAt: null },
      },
    });
    if (!r) fail('任务已停止或执行权已变化', 409);
    const [s, m] = await Promise.all([
      this.published(tx),
      tx.agentMemory.findUnique({ where: { userId: r.userId } }),
    ]);
    if (!s?.config.enabled) fail('助手已停用', 409);
    if ((m?.profileRevision ?? 0) !== r.profileRevision || (m?.revision ?? 0) !== r.memoryRevision)
      fail('资料已变化，请补充新要求后继续', 409);
    requireAgentMemory(await this.memory(run.userId, tx));
    await this.skills.guard(tx, r);
    const original = r.modelSnapshot
      ? null
      : await tx.agentConfigVersion.findUniqueOrThrow({ where: { id: r.configVersionId } });
    const models = this.runConfig(r, original?.config ?? s.config);
    return {
      run: r,
      current: {
        ...s.config,
        plannerModelId: models.plannerModelId,
        imageModelId: models.imageModelId,
      },
    };
  }
  async write<T>(run: AgentRun, lease: string, fn: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(
      async (tx) => {
        await this.engine.authorize(tx, run.userId, run.sessionId);
        await lockAccount(tx, run.userId);
        await this.guard(tx, run, lease);
        return fn(tx);
      },
      { timeout: 10000 },
    );
  }
  async adminRunLoadedSkills(runId: string, userId: string) {
    const loaded = await this.db.agentRunSkill.findMany({
      where: { runId, userId },
      select: { skillVersionId: true },
    });
    if (!loaded.length) return [];
    const skills = await this.db.agentSkill.findMany({
      where: { contentId: { in: loaded.map((skill) => skill.skillVersionId) } },
      select: { config: true },
    });
    return skills.map((skill) => ({ name: (skill.config as { name?: string }).name ?? '' }));
  }

  async adminRuns(page = 1) {
    const rows = await this.db.agentRun.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * 20,
      take: 20,
      select: {
        id: true,
        userId: true,
        taskId: true,
        status: true,
        turnCount: true,
        toolCount: true,
        imageCount: true,
        errorCode: true,
        createdAt: true,
        deliveryCount: true,
        completedCount: true,
      },
    });
    return Promise.all(
      rows.map(async (row) => {
        const skills = await this.adminRunLoadedSkills(row.id, row.userId);
        const steps = await this.db.agentStep.findMany({
          where: { runId: row.id, requestId: { not: null } },
          select: { requestId: true },
        });
        const requests = await this.db.aiRequest.findMany({
          where: { id: { in: steps.flatMap((s) => (s.requestId ? [s.requestId] : [])) } },
          include: { reservation: true },
        });
        return {
          ...row,
          skills,
          charged: creditsString(
            requests.reduce(
              (n, r) => n + (r.reservation?.settled ?? 0n) - r.failureRefundedCredits,
              0n,
            ),
          ),
        };
      }),
    );
  }
  async feedbackStats() {
    const [groups, skills] = await Promise.all([
      this.db.agentTaskFeedback.groupBy({
        by: ['rating', 'reason'],
        _count: { _all: true },
      }),
      this.db.$queryRaw<{ skillId: string; name: string; count: bigint }[]>`
        SELECT rs."skillId" AS "skillId",
               COALESCE(v.config->>'name', '') AS name,
               COUNT(DISTINCT f.id)::bigint AS count
        FROM "AgentTaskFeedback" f
        JOIN "AgentRun" r ON r."taskId" = f."taskId" AND r."userId" = f."userId"
        JOIN "AgentRunSkill" rs ON rs."runId" = r.id AND rs."userId" = f."userId"
        JOIN "AgentSkill" v ON v.id = rs."skillId" AND v."contentId" = rs."skillVersionId"
        GROUP BY rs."skillId", v.config->>'name'
        ORDER BY count DESC, name ASC
        LIMIT 20
      `,
    ]);
    return {
      total: groups.reduce((total, row) => total + row._count._all, 0),
      ratings: groups.reduce<Record<string, number>>((result, row) => {
        result[row.rating] = (result[row.rating] ?? 0) + row._count._all;
        return result;
      }, {}),
      reasons: groups.reduce<Record<string, number>>((result, row) => {
        if (row.reason) result[row.reason] = (result[row.reason] ?? 0) + row._count._all;
        return result;
      }, {}),
      skills: skills.map((row) => ({
        skillId: row.skillId,
        name: row.name,
        count: Number(row.count),
      })),
    };
  }
  async adminGuestShowcase(actorId: string): Promise<AdminAgentGuestShowcaseResponse> {
    const [settings, tasks] = await Promise.all([
      this.db.agentSettings.findUnique({
        where: { id: 'default' },
        select: { guestShowcase: true, guestShowcaseRevision: true },
      }),
      this.db.agentTask.findMany({
        where: {
          userId: actorId,
          deletedAt: null,
          runs: { some: { status: { in: ['SUCCEEDED', 'PARTIAL'] } } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 30,
        select: {
          id: true,
          title: true,
          updatedAt: true,
          _count: { select: { messages: true } },
          runs: {
            where: { status: { in: ['SUCCEEDED', 'PARTIAL'] } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { status: true },
          },
        },
      }),
    ]);
    return {
      revision: settings?.guestShowcaseRevision ?? 0,
      config: parseAgentGuestShowcase(settings?.guestShowcase),
      taskOptions: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        updatedAt: task.updatedAt.toISOString(),
        messageCount: task._count.messages,
        status: task.runs[0]?.status ?? 'SUCCEEDED',
      })),
    };
  }
  async saveGuestShowcase(
    userId: string,
    sessionId: string,
    body: unknown,
  ): Promise<AdminAgentGuestShowcaseResponse> {
    const { revision, config } = parse(saveAgentGuestShowcaseSchema, body);
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId, true);
      await lockAccount(tx, userId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(715022)`;
      const settings = await tx.agentSettings.findUnique({
        where: { id: 'default' },
        select: { guestShowcaseRevision: true },
      });
      if ((settings?.guestShowcaseRevision ?? 0) !== revision) {
        fail('游客示例配置已更新，请刷新后重试', 409);
      }
      if (config.enabled && config.mode === 'task' && config.taskId) {
        const owned = await tx.agentTask.findFirst({
          where: {
            id: config.taskId,
            userId,
            deletedAt: null,
            runs: { some: { status: { in: ['SUCCEEDED', 'PARTIAL'] } } },
          },
          select: { id: true },
        });
        if (!owned) fail('仅可选择当前管理员名下已完成的助手任务作为游客示例', 400);
      }
      const nextRevision = revision + 1;
      await tx.agentSettings.upsert({
        where: { id: 'default' },
        create: {
          id: 'default',
          draft: { ...defaultConfig } as unknown as Prisma.InputJsonValue,
          guestShowcase: config as unknown as Prisma.InputJsonValue,
          guestShowcaseRevision: nextRevision,
        },
        update: {
          guestShowcase: config as unknown as Prisma.InputJsonValue,
          guestShowcaseRevision: nextRevision,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.guest-showcase.saved',
          targetType: 'AgentSettings',
          targetId: 'default',
          detail: {
            revision: nextRevision,
            enabled: config.enabled,
            mode: config.mode,
            taskId: config.taskId,
          },
        },
      });
    });
    return this.adminGuestShowcase(userId);
  }
  async publicShowcase(): Promise<PublicAgentShowcaseResponse> {
    const [catalog, starters, skills, settings] = await Promise.all([
      this.catalog(),
      this.starterSettings(),
      this.skills.publicList(),
      this.db.agentSettings.findUnique({
        where: { id: 'default' },
        select: { guestShowcase: true },
      }),
    ]);
    const config = parseAgentGuestShowcase(settings?.guestShowcase);
    let sample: PublicAgentSampleView | null = null;
    if (config.enabled && config.mode === 'custom' && config.customSample) {
      const custom = config.customSample;
      sample = {
        source: 'custom',
        title: custom.title,
        planGoal: custom.planSummary,
        steps: custom.steps.map((step, index) => ({
          id: `custom-step-${index + 1}`,
          name: step,
          status: 'SUCCEEDED',
        })),
        messages: [
          { id: 'custom-user', role: 'user', content: custom.userPrompt },
          { id: 'custom-assistant', role: 'assistant', content: custom.assistantReply },
        ],
        proposal: custom.proposalTitle
          ? {
              title: custom.proposalTitle,
              description: custom.proposalDescription || custom.proposalTitle,
            }
          : null,
      };
    } else if (config.enabled && config.mode === 'task' && config.taskId) {
      const task = await this.db.agentTask.findFirst({
        where: { id: config.taskId, deletedAt: null },
        include: {
          messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 12 },
          runs: {
            where: { status: { in: ['SUCCEEDED', 'PARTIAL'] } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { steps: { orderBy: { createdAt: 'asc' }, take: 12 } },
          },
        },
      });
      if (task) {
        const [plan, proposals] = await Promise.all([
          this.taskState.read(task.userId, task.id).catch(() => null),
          this.proposals.views(task.userId, task.id).catch(() => []),
        ]);
        const messages = task.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            id: m.id,
            role: m.role as 'user' | 'assistant',
            content: this.open<string>(m.id, m.encryptedContent),
          }));
        if (messages.length > 0) {
          const latestRun = task.runs[0];
          const firstProposal = proposals[0];
          sample = {
            source: 'task',
            title: task.title,
            planGoal: plan?.goal ?? task.title,
            steps: (latestRun?.steps ?? [])
              .filter((s) => !(s.name === 'planner' && s.status === 'SUCCEEDED'))
              .map((s) => ({
                id: s.id,
                name: executionLabels[s.name] ?? s.name,
                status: s.status,
              })),
            messages,
            proposal: firstProposal
              ? {
                  title: firstProposal.title,
                  description: firstProposal.direction || firstProposal.reason,
                  ...(firstProposal.tool === 'generate_video' ? {} : { size: firstProposal.size }),
                }
              : null,
          };
        }
      }
    }
    return {
      catalog,
      starters: starters.cards,
      skills,
      sample,
    };
  }
}
