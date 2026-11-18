import { randomUUID } from 'node:crypto';
import { Prisma, type AgentRun } from '@prisma/client';
import { z } from 'zod';
import { type SkillDefinition, type SkillView } from '../../contracts/src/agent-capabilities';
import { checkChars, generationPolicy, runPolicy } from '../../generation/src/limits';
import { toolSchemas, enabledAgentTools, removedAgentTools } from './config';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { fail, parse, type AgentPlatform } from './service';
import {
  skillImportSchema,
  inspectSkillMarkdown,
  skillInstructions,
  exportSkillMarkdown,
  readSkillDefinition,
} from './skill-markdown';
import { lockAccount } from '../../billing/src/credits';
import { agentFrameworkTools, type AgentConfig } from '../../contracts/src/agent';

export const automaticSkillSelectionVersion = 3;
const deletedSkillMessage = '本批次引用的技能已永久删除，请发送新消息继续';

export interface SkillManifest {
  id: string;
  versionId: string;
  name: string;
  version: number;
  description: string;
  applicability: string;
  exclusions: string;
}
const manifestSchema = z.array(
  z.object({
    id: z.uuid(),
    versionId: z.uuid(),
    name: z.string(),
    version: z.number(),
    description: z.string(),
    applicability: z.string(),
    exclusions: z.string(),
  }),
);

const commonTerms = new Set([
  '酒店',
  '运营',
  '用户',
  '内容',
  '助手',
  '根据',
  '使用',
  '需要',
  '提供',
]);

function matchTerms(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase();
  const terms = new Set(normalized.match(/[a-z0-9]{2,}/g));
  for (const phrase of normalized.match(/\p{Script=Han}+/gu) ?? []) {
    const chars = Array.from(phrase);
    for (let index = 1; index < chars.length; index++) {
      const term = chars[index - 1]! + chars[index]!;
      if (!commonTerms.has(term)) terms.add(term);
    }
  }
  return terms;
}

function matchScore(
  skill: Pick<
    SkillDefinition,
    'name' | 'code' | 'description' | 'category' | 'applicability' | 'keywords'
  >,
  query: ReadonlySet<string>,
) {
  const overlap = (text: string) => [...matchTerms(text)].filter((term) => query.has(term)).length;
  const score =
    overlap([skill.name, skill.code, ...(skill.keywords ?? [])].join(' ')) * 4 +
    overlap(skill.description + ' ' + skill.applicability) * 2;
  return score >= 4 ? score + overlap(skill.category) : 0;
}

export class AgentSkills {
  constructor(readonly p: AgentPlatform) {}
  async list(page = 1) {
    const rows = await this.p.db.agentSkill.findMany({
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * 20,
      take: 20,
    });
    const items: SkillView[] = await Promise.all(
      rows.map(async (s) => ({
        id: s.id,
        code: s.code,
        revision: s.revision,
        enabled: s.enabled,
        autoSelectable: s.autoSelectable,
        currentVersionId: s.currentVersionId,
        draft: readSkillDefinition(s.draft),
        versions: (
          await this.p.db.agentSkillVersion.findMany({
            where: { skillId: s.id },
            orderBy: { version: 'desc' },
          })
        ).map((v) => ({
          id: v.id,
          version: v.version,
          config: readSkillDefinition(v.config),
          createdAt: v.createdAt.toISOString(),
        })),
      })),
    );
    return { items, total: await this.p.db.agentSkill.count(), page };
  }
  async preview(value: unknown) {
    const document = this.document(value);
    const config = document.config;
    if (!config)
      return { ...document, unavailableTools: [], characters: document.instructions.length };
    await this.validate(config);
    const current = await this.p.published();
    const enabled = new Set<string>(
      current?.config.enabled ? enabledAgentTools(current.config) : [],
    );
    const existing = await this.p.db.agentSkill.findUnique({
      where: { code: config.code },
      select: { id: true },
    });
    return {
      ...document,
      existingSkillId: existing?.id ?? null,
      config,
      characters: JSON.stringify(config).length,
      unavailableTools: config.tools.filter((t) => !enabled.has(t)),
      instructions: this.instructions(config),
    };
  }
  async validate(
    config: SkillDefinition,
    tx: Prisma.TransactionClient | typeof this.p.db = this.p.db,
  ) {
    if (
      config.tools.some(
        (t) => !Object.hasOwn(toolSchemas, t) || agentFrameworkTools.some((name) => name === t),
      )
    )
      fail('技能包含未注册的业务工具', 400);
    const policy = await generationPolicy(tx);
    checkChars(config.instructions, policy.limits.templatePromptChars, '技能工作方法');
    checkChars(JSON.stringify(config), policy.limits.textPromptChars, '技能内容');
    checkChars(
      JSON.stringify({
        skillVersionId: '00000000-0000-4000-8000-000000000000',
        config: this.payload(config),
      }),
      policy.limits.toolResultChars,
      '技能工具结果',
    );
  }
  async save(actorId: string, sessionId: string, body: unknown, id?: string, publish = false) {
    const q = parse(skillImportSchema.extend({ revision: z.number().int().min(0) }).strict(), body);
    const config = this.document({
      fileName: q.fileName,
      markdown: q.markdown,
      metadata: q.metadata,
    }).config;
    if (!config) fail('请补齐技能标识、名称和简短说明', 400);
    return this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      await this.validate(config, tx);
      if (id) await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE`;
      const old = id ? await tx.agentSkill.findUnique({ where: { id } }) : null;
      if (id && !old) fail('技能不存在', 404);
      if ((old?.revision ?? 0) !== q.revision) fail('技能已更新，请重新读取', 409);
      if (old && old.code !== config.code) fail('技能标识发布后不可修改', 409);
      const duplicate = await tx.agentSkill.findUnique({ where: { code: config.code } });
      if (duplicate && duplicate.id !== id) fail('技能标识已存在', 409);
      const skillId = id ?? randomUUID();
      if (!old)
        await tx.agentSkill.create({ data: { id: skillId, code: config.code, draft: config } });
      let currentVersionId = old?.currentVersionId ?? null;
      if (publish) {
        const previous = await tx.agentSkillVersion.findFirst({
          where: { skillId },
          orderBy: { version: 'desc' },
        });
        currentVersionId = (
          await tx.agentSkillVersion.create({
            data: { skillId, version: (previous?.version ?? 0) + 1, config: config },
          })
        ).id;
      }
      if (old || publish)
        await tx.agentSkill.update({
          where: { id: skillId },
          data: {
            draft: config,
            revision: { increment: 1 },
            currentVersionId,
            ...(publish ? { enabled: true } : {}),
          },
        });
      await tx.auditLog.create({
        data: {
          actorId,
          action: publish ? 'agent.skill.published' : 'agent.skill.saved',
          targetType: 'AgentSkill',
          targetId: skillId,
          detail: { versionId: currentVersionId },
        },
      });
      return {
        id: skillId,
        revision: (await tx.agentSkill.findUniqueOrThrow({ where: { id: skillId } })).revision,
      };
    });
  }
  async toggle(actorId: string, sessionId: string, id: string, body: unknown) {
    const q = parse(
      z
        .object({
          revision: z.number().int().min(1),
          enabled: z.boolean().optional(),
          autoSelectable: z.boolean().optional(),
        })
        .strict()
        .refine((v) => v.enabled !== undefined || v.autoSelectable !== undefined),
      body,
    );
    await this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.agentSkill.findUnique({ where: { id } });
      if (!row || row.revision !== q.revision) fail('技能不存在或已更新', 409);
      if ((q.enabled || q.autoSelectable) && !row.currentVersionId) fail('请先发布技能', 409);
      await tx.agentSkill.update({
        where: { id },
        data: {
          enabled: q.enabled,
          autoSelectable: q.autoSelectable,
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'agent.skill.toggled',
          targetType: 'AgentSkill',
          targetId: id,
          detail: {
            enabled: q.enabled ?? row.enabled,
            autoSelectable: q.autoSelectable ?? row.autoSelectable,
          },
        },
      });
    });
  }
  async remove(actorId: string, sessionId: string, id: string, body: unknown) {
    const q = parse(z.object({ revision: z.number().int().positive() }).strict(), body);
    try {
      return await this.p.db.$transaction(
        async (tx) => {
          await this.p.engine.authorize(tx, actorId, sessionId, true);
          await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE NOWAIT`;
          const skill = await tx.agentSkill.findUnique({ where: { id } });
          if (!skill) fail('技能不存在', 404);
          if (skill.revision !== q.revision) fail('技能已更新，请重新读取', 409);

          const affected = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "AgentRun"
          WHERE "skillCatalog" @> jsonb_build_array(jsonb_build_object('id', ${id}::text))
          ORDER BY id FOR UPDATE NOWAIT
        `;
          const ids = affected.map((r) => r.id);
          const runs = await tx.agentRun.findMany({ where: { id: { in: ids } } });
          const busy =
            runs.some(
              (r) =>
                ['RUNNING', 'WAITING_TOOL', 'RECONCILIATION'].includes(r.status) ||
                (r.leaseExpiresAt && r.leaseExpiresAt.getTime() > Date.now()),
            ) ||
            (ids.length > 0 &&
              (await tx.agentStep.count({
                where: {
                  runId: { in: ids },
                  status: { in: ['WAITING', 'RECONCILIATION'] },
                  OR: [
                    { requestId: { not: null } },
                    { name: { in: ['render_ota', 'web_search'] } },
                  ],
                },
              })) > 0);
          if (busy) fail('仍有任务正在使用该技能，请等任务结束后再删除', 409);

          const steps = await tx.agentStep.findMany({
            where: { runId: { in: ids }, name: { in: ['planner', 'load_skill'] } },
            select: { id: true, name: true, requestId: true, encryptedInput: true },
          });
          const deletedVersions = new Set(
            runs.flatMap((r) =>
              this.manifest(r)
                .filter((entry) => entry.id === id)
                .map((entry) => entry.versionId),
            ),
          );
          const loads = steps.filter(
            (s) =>
              s.name === 'load_skill' &&
              deletedVersions.has(
                this.p.open<{ versionId: string }>(s.id, s.encryptedInput).versionId,
              ),
          );
          const planners = steps.filter((s) => s.name === 'planner');

          await tx.agentSkill.delete({ where: { id } });
          await tx.agentActionProposal.updateMany({
            where: { runId: { in: ids }, status: 'PENDING' },
            data: { status: 'STALE' },
          });
          for (const run of runs) {
            const stop = ['QUEUED', 'FOLLOWUP', 'WAITING_APPROVAL'].includes(run.status);
            await tx.agentRun.update({
              where: { id: run.id },
              data: {
                skillCatalog: this.manifest(run).filter(
                  (entry) => entry.id !== id,
                ) as unknown as Prisma.InputJsonValue,
                skillContextPurged: true,
                encryptedContext: null,
                leaseToken: null,
                leaseExpiresAt: null,
                ...(stop
                  ? { status: 'STOPPED', stopRequested: true, errorCode: 'SKILL_DELETED' }
                  : {}),
              },
            });
          }
          await tx.agentStep.deleteMany({ where: { id: { in: loads.map((s) => s.id) } } });
          await tx.agentStep.updateMany({
            where: { id: { in: planners.map((s) => s.id) } },
            data: { encryptedOutput: null, encryptedPreview: null },
          });
          await tx.aiRequest.updateMany({
            where: { id: { in: planners.flatMap((s) => (s.requestId ? [s.requestId] : [])) } },
            data: { encryptedInput: null, encryptedResult: null },
          });
          await tx.agentTask.updateMany({
            where: { id: { in: [...new Set(runs.map((r) => r.taskId))] } },
            data: { revision: { increment: 1 }, updatedAt: new Date() },
          });
          await tx.auditLog.create({
            data: {
              actorId,
              action: 'agent.skill.deleted',
              targetType: 'AgentSkill',
              targetId: id,
              detail: { affectedRuns: runs.length },
            },
          });
          return { message: '技能已永久删除' };
        },
        { timeout: 15000 },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || (error.code === 'P2010' && error.meta?.code === '55P03'))
      )
        fail('技能或相关任务正在更新，请稍后再试', 409);
      throw error;
    }
  }
  document(value: unknown) {
    const q = parse(skillImportSchema, value);
    try {
      return inspectSkillMarkdown(q);
    } catch (error) {
      fail(error instanceof Error ? error.message : '技能文件无法解析', 400);
    }
  }
  async get(id: string): Promise<SkillView> {
    const row = await this.p.db.agentSkill.findUnique({ where: { id } });
    if (!row) fail('技能不存在', 404);
    const versions = await this.p.db.agentSkillVersion.findMany({
      where: { skillId: id },
      orderBy: { version: 'desc' },
    });
    return {
      id,
      code: row.code,
      revision: row.revision,
      enabled: row.enabled,
      autoSelectable: row.autoSelectable,
      currentVersionId: row.currentVersionId,
      draft: readSkillDefinition(row.draft),
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        config: readSkillDefinition(v.config),
        createdAt: v.createdAt.toISOString(),
      })),
    };
  }
  async export(id: string, versionId?: string) {
    const row = await this.p.db.agentSkill.findUnique({ where: { id } });
    if (!row) fail('技能不存在', 404);
    const version = versionId
      ? await this.p.db.agentSkillVersion.findFirst({ where: { id: versionId, skillId: id } })
      : null;
    if (versionId && !version) fail('技能版本不存在', 404);
    const config = readSkillDefinition(version?.config ?? row.draft);
    return { fileName: row.code + '.md', markdown: exportSkillMarkdown(config) };
  }
  async userList(userId: string, query: { page: number; search: string; category: string }) {
    const preferences = await this.p.db.userAgentSkill.findMany({ where: { userId } });
    const chosen = preferences.filter((p) => p.enabled).map((p) => p.skillId);
    const skills = await this.p.db.agentSkill.findMany({
      where: { enabled: true, currentVersionId: { not: null } },
      orderBy: [{ code: 'asc' }],
    });
    const versions = await this.p.db.agentSkillVersion.findMany({
      where: {
        id: { in: skills.flatMap((s) => (s.currentVersionId ? [s.currentVersionId] : [])) },
      },
    });
    const all = skills.map((s) => {
      const version = versions.find((v) => v.id === s.currentVersionId)!;
      const config = readSkillDefinition(version.config);
      const preference = preferences.find((p) => p.skillId === s.id);
      return {
        id: s.id,
        code: s.code,
        name: config.name,
        description: config.description,
        category: config.category,
        version: version.version,
        userEnabled: !!preference?.enabled,
        revision: preference?.revision ?? 0,
      };
    });
    const term = query.search.toLocaleLowerCase();
    const filtered = all.filter(
      (s) =>
        (!query.category || s.category === query.category) &&
        (!term || (s.name + ' ' + s.description + ' ' + s.code).toLocaleLowerCase().includes(term)),
    );
    return {
      items: filtered.slice((query.page - 1) * 20, query.page * 20),
      total: filtered.length,
      page: query.page,
      selectedIds: chosen.filter((id) => skills.some((s) => s.id === id)),
      maxSkills: (await this.p.published())?.config.maxSkills ?? 2,
    };
  }
  async preference(userId: string, sessionId: string, skillId: string, body: unknown) {
    const q = parse(
      z.object({ enabled: z.boolean(), revision: z.number().int().min(0) }).strict(),
      body,
    );
    return this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${skillId}::uuid FOR SHARE`;
      const skill = await tx.agentSkill.findUnique({ where: { id: skillId } });
      if (!skill || (q.enabled && (!skill.enabled || !skill.currentVersionId)))
        fail('技能尚未发布或已停用', 409);
      const old = await tx.userAgentSkill.findUnique({
        where: { userId_skillId: { userId, skillId } },
      });
      if ((old?.revision ?? 0) !== q.revision) fail('技能选择已更新，请刷新后重试', 409);
      if (q.enabled && !old?.enabled) {
        const chosen = await tx.userAgentSkill.findMany({ where: { userId, enabled: true } });
        const count = await tx.agentSkill.count({
          where: {
            id: { in: chosen.map((p) => p.skillId) },
            enabled: true,
            currentVersionId: { not: null },
          },
        });
        if (count >= ((await this.p.published(tx))?.config.maxSkills ?? 2))
          fail('已达到可启用技能数量上限', 409);
      }
      return tx.userAgentSkill.upsert({
        where: { userId_skillId: { userId, skillId } },
        create: { userId, skillId, enabled: q.enabled },
        update: { enabled: q.enabled, revision: { increment: 1 } },
        select: { enabled: true, revision: true },
      });
    });
  }
  async catalog(
    tx: Prisma.TransactionClient,
    ids: string[],
    config: AgentConfig,
  ): Promise<SkillManifest[]> {
    for (const id of [...ids].sort())
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR SHARE`;
    const skills = await tx.agentSkill.findMany({
      where: { id: { in: ids }, enabled: true, currentVersionId: { not: null } },
    });
    if (skills.length !== ids.length) fail('所选技能尚未发布或已停用，请更新技能选择', 409);
    if (ids.length > (config.maxSkills ?? 2)) fail('所选技能超过本批次数量上限', 400);
    const versions = await tx.agentSkillVersion.findMany({
      where: { id: { in: skills.map((s) => s.currentVersionId!) } },
    });
    checkChars(
      versions.map((v) => this.instructions(readSkillDefinition(v.config))).join(''),
      config.maxSkillChars === undefined ? 12000 : config.maxSkillChars,
      '所选技能正文合计',
    );
    return ids.map((id) => {
      const version = versions.find((v) => v.skillId === id)!;
      const c = readSkillDefinition(version.config);
      return {
        id,
        versionId: version.id,
        version: version.version,
        name: c.name,
        description: c.description,
        applicability: c.applicability,
        exclusions: c.exclusions,
      };
    });
  }
  async automaticCatalog(
    tx: Prisma.TransactionClient,
    message: string,
    config: AgentConfig,
  ): Promise<SkillManifest[]> {
    const query = matchTerms(message);
    if (!query.size) return [];
    const skills = await tx.$queryRaw<
      {
        id: string;
        versionId: string;
        code: string;
        name: string;
        description: string;
        category: string;
        applicability: string;
        keywords: string[] | null;
      }[]
    >`
      SELECT s.id, v.id AS "versionId", s.code, v.config->>'name' AS name,
        COALESCE(v.config->>'description', '') AS description,
        COALESCE(v.config->>'category', '') AS category,
        COALESCE(v.config->>'applicability', '') AS applicability,
        v.config->'keywords' AS keywords
      FROM "AgentSkill" s JOIN "AgentSkillVersion" v ON v.id = s."currentVersionId"
      WHERE s.enabled AND s."autoSelectable"
    `;
    const ranked = skills
      .map((s) => ({ ...s, score: matchScore({ ...s, keywords: s.keywords ?? [] }, query) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.code.localeCompare(b.code))
      .slice(0, 6);
    if (!ranked.length) return [];

    const locked = await tx.$queryRaw<{ id: string; currentVersionId: string }[]>`
      SELECT id, "currentVersionId" FROM "AgentSkill"
      WHERE id IN (${Prisma.join(ranked.map((s) => Prisma.sql`${s.id}::uuid`))})
        AND enabled AND "autoSelectable"
      ORDER BY id FOR SHARE
    `;
    const available = ranked.filter((s) =>
      locked.some((row) => row.id === s.id && row.currentVersionId === s.versionId),
    );
    const versions = await tx.agentSkillVersion.findMany({
      where: { id: { in: available.map((s) => s.versionId) } },
    });
    const maximum = config.maxSkillChars === undefined ? 12000 : config.maxSkillChars;
    return available.flatMap((s) => {
      const version = versions.find((v) => v.id === s.versionId)!;
      const definition = readSkillDefinition(version.config);
      if (maximum !== null && this.instructions(definition).length > maximum) return [];
      return [
        {
          id: s.id,
          versionId: version.id,
          version: version.version,
          name: definition.name,
          description: definition.description,
          applicability: definition.applicability.slice(0, 180),
          exclusions: definition.exclusions.slice(0, 180),
        },
      ];
    });
  }
  async lockReplay(tx: Prisma.TransactionClient, run: AgentRun) {
    for (const id of this.manifest(run)
      .map((entry) => entry.id)
      .sort())
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR SHARE`;
    await this.assertReusable(await tx.agentRun.findUniqueOrThrow({ where: { id: run.id } }), tx);
  }
  async assertReusable(run: AgentRun, db: Prisma.TransactionClient | typeof this.p.db = this.p.db) {
    if (run.skillContextPurged) fail(deletedSkillMessage, 409);
    if (run.skillSelectionVersion !== 1) return;
    if (run.encryptedContext) {
      const retired = [...removedAgentTools, 'load_skill'];
      const context = this.p.open<AgentMessage[]>(run.id + ':context', run.encryptedContext);
      if (
        context.some(
          (message) =>
            (message.role === 'toolResult' && retired.includes(message.toolName)) ||
            (message.role === 'assistant' &&
              message.content.some(
                (block) => block.type === 'toolCall' && retired.includes(block.name),
              )),
        )
      )
        fail('该批次包含旧版技能或经验上下文，请发送新消息继续', 409);
    }
    if (
      run.skillSelectionVersion === 1 &&
      (this.manifest(run).length ||
        (await db.agentStep.count({
          where: {
            runId: run.id,
            name: { in: ['search_experiences', 'save_experience', 'delete_experience'] },
          },
        })))
    )
      fail('该批次使用旧版技能或已移除的经验功能，请发送新消息继续', 409);
  }
  manifest(run: AgentRun) {
    return run.skillCatalog ? manifestSchema.parse(run.skillCatalog) : [];
  }
  explanation(run: AgentRun, skill: SkillManifest) {
    const selectionMode =
      run.skillSelectionVersion === automaticSkillSelectionVersion ? 'auto' : 'manual';
    if (selectionMode === 'manual') return { selectionMode } as const;
    let message: string;
    try {
      message = this.p.open<{ message: string }>(run.id, run.encryptedInput).message;
    } catch {
      return { selectionMode, reason: '根据本轮任务匹配' } as const;
    }
    const query = matchTerms(message);
    const matchedTerms = [
      ...matchTerms(skill.name + ' ' + skill.description + ' ' + skill.applicability),
    ]
      .filter((term) => query.has(term))
      .slice(0, 4);
    return {
      selectionMode,
      reason: matchedTerms.length ? '匹配：' + matchedTerms.join('、') : '根据本轮任务匹配',
      ...(matchedTerms.length ? { matchedTerms } : {}),
    } as const;
  }
  instructions(config: SkillDefinition) {
    return skillInstructions(config);
  }
  payload(config: SkillDefinition) {
    return {
      code: config.code,
      name: config.name,
      description: config.description,
      tools: config.tools,
      instructions: this.instructions(config),
    };
  }
  async load(run: AgentRun, lease: string, versionId: string) {
    const automatic = run.skillSelectionVersion === automaticSkillSelectionVersion;
    if (run.skillSelectionVersion !== 2 && !automatic) fail('请重新选择技能并发送新消息', 409);
    const candidate = this.manifest(run).find((v) => v.versionId === versionId);
    if (!candidate) fail('技能不在本批次候选目录中', 403);
    return this.p.write(run, lease, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${candidate.id}::uuid FOR SHARE`;
      const skill = await tx.agentSkill.findUnique({ where: { id: candidate.id } });
      if (automatic && (!skill?.enabled || !skill.autoSelectable))
        return { status: 'UNAVAILABLE', message: '该技能已不可自动选用，请继续处理任务' };
      if (!skill?.enabled) fail('技能已停用', 409);
      const version = await tx.agentSkillVersion.findUniqueOrThrow({ where: { id: versionId } });
      const config = readSkillDefinition(version.config);
      const loaded = await tx.agentRunSkill.findMany({ where: { runId: run.id } });
      const settings = this.p.runConfig(
        run,
        (await tx.agentConfigVersion.findUniqueOrThrow({ where: { id: run.configVersionId } }))
          .config,
      );
      const previous = loaded.find((s) => s.skillId === candidate.id);
      if (!previous && loaded.length >= (settings.maxSkills ?? 2)) {
        if (automatic) return { status: 'UNAVAILABLE', message: '已达到本批次技能数量上限' };
        fail('已达到本批次技能数量上限', 429);
      }
      const versions = await tx.agentSkillVersion.findMany({
        where: { id: { in: loaded.map((s) => s.skillVersionId) } },
      });
      const size =
        versions.reduce((n, v) => n + this.instructions(readSkillDefinition(v.config)).length, 0) +
        (previous ? 0 : this.instructions(config).length);
      checkChars(
        JSON.stringify({ skillVersionId: versionId, config: this.payload(config) }),
        runPolicy(run).limits.toolResultChars,
        '技能正文',
      );
      const maximum = settings.maxSkillChars === undefined ? 12000 : settings.maxSkillChars;
      if (automatic && maximum !== null && size > maximum)
        return { status: 'UNAVAILABLE', message: '已达到本批次技能正文上限' };
      checkChars('x'.repeat(size), maximum, '已加载技能合计');
      if (!previous)
        await tx.agentRunSkill.create({
          data: {
            runId: run.id,
            userId: run.userId,
            skillId: candidate.id,
            skillVersionId: versionId,
          },
        });
      await this.p.touch(tx, run.taskId);
      return { skillVersionId: versionId, config: this.payload(config) };
    });
  }
  async guard(tx: Prisma.TransactionClient, run: AgentRun, tool?: string) {
    if (run.skillContextPurged) fail(deletedSkillMessage, 409);
    const loaded = await tx.agentRunSkill.findMany({
      where: { runId: run.id },
      orderBy: { skillId: 'asc' },
    });
    if (!loaded.length) return;
    for (const skill of loaded)
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${skill.skillId}::uuid FOR SHARE`;
    const skills = await tx.agentSkill.findMany({
      where: {
        id: { in: loaded.map((s) => s.skillId) },
        enabled: true,
        ...(run.skillSelectionVersion === automaticSkillSelectionVersion
          ? { autoSelectable: true }
          : {}),
      },
    });
    if (skills.length !== loaded.length) fail('本批次使用的技能已停用，请发送新的要求继续', 409);
    if (
      !tool ||
      tool === 'planner' ||
      agentFrameworkTools.some((name) => name === tool) ||
      ['read_profile', 'find_materials', 'read_creation', 'get_job_result'].includes(tool)
    )
      return;
    const versions = await tx.agentSkillVersion.findMany({
      where: { id: { in: loaded.map((s) => s.skillVersionId) } },
    });
    if (!versions.some((v) => readSkillDefinition(v.config).tools.includes(tool)))
      fail('当前技能未开放此业务工具', 403);
  }
}
