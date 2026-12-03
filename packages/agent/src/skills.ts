import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, type AgentRun, type AgentSkill, type AgentStep } from '@prisma/client';
import { z } from 'zod';
import {
  capabilitySchemas,
  type SkillDefinition,
  type SkillView,
} from '../../contracts/src/agent-capabilities';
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
const retiredSkillMessage = '本批次使用的技能已更新或已永久删除，请发送新消息继续';

function skillView(row: AgentSkill): SkillView {
  return {
    id: row.id,
    code: row.code,
    revision: row.revision,
    enabled: row.enabled,
    autoSelectable: row.autoSelectable,
    config: readSkillDefinition(row.config),
  };
}

export interface SkillManifest {
  id: string;
  versionId: string;
  name: string;
  description: string;
  applicability: string;
  exclusions: string;
}
const manifestSchema = z.array(
  z.object({
    id: z.uuid(),
    versionId: z.uuid(),
    name: z.string(),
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
    return { items: rows.map(skillView), total: await this.p.db.agentSkill.count(), page };
  }
  async preview(value: unknown) {
    const document = this.document(value);
    const config = document.config;
    if (!config)
      return { ...document, unavailableTools: [], characters: document.instructions.length };
    this.validateTools(config);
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
      characters: config.instructions.length,
      unavailableTools: config.tools.filter((t) => !enabled.has(t)),
    };
  }
  private validateTools(config: SkillDefinition) {
    if (
      config.tools.some(
        (t) => !Object.hasOwn(toolSchemas, t) || agentFrameworkTools.some((name) => name === t),
      )
    )
      fail('技能包含未注册的业务工具', 400);
  }
  async save(actorId: string, sessionId: string, body: unknown, id?: string) {
    const q = parse(skillImportSchema.extend({ revision: z.number().int().min(0) }).strict(), body);
    const config = this.document({
      fileName: q.fileName,
      markdown: q.markdown,
      metadata: q.metadata,
    }).config;
    if (!config) fail('请补齐技能标识、名称和简短说明', 400);
    this.validateTools(config);

    return this.updateContent(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      if (id)
        await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE NOWAIT`;
      const old = id ? await tx.agentSkill.findUnique({ where: { id } }) : null;
      if (id && !old) fail('技能不存在', 404);
      if ((old?.revision ?? 0) !== q.revision) fail('技能已更新，请重新读取', 409);
      if (old && old.code !== config.code) fail('技能标识不可修改', 409);
      const changed = old && !isDeepStrictEqual(old.config, config);
      const row = old
        ? await tx.agentSkill.update({
            where: { id: old.id },
            data: {
              revision: { increment: 1 },
              ...(changed ? { config, contentId: randomUUID() } : {}),
            },
          })
        : await tx.agentSkill.create({ data: { code: config.code, config } });
      if (changed)
        await tx.$queryRaw`SELECT purge_retired_agent_skill_content(${row.id}::uuid, 'SKILL_CHANGED')`;
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'agent.skill.saved',
          targetType: 'AgentSkill',
          targetId: row.id,
          detail: { revision: row.revision },
        },
      });
      return { id: row.id, revision: row.revision };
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
    return this.updateContent(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE NOWAIT`;
      const skill = await tx.agentSkill.findUnique({ where: { id } });
      if (!skill) fail('技能不存在', 404);
      if (skill.revision !== q.revision) fail('技能已更新，请重新读取', 409);

      await tx.agentSkill.delete({ where: { id } });
      const [purged] = await tx.$queryRaw<{ count: number }[]>`
        SELECT purge_retired_agent_skill_content(${id}::uuid, 'SKILL_DELETED') AS count
      `;
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'agent.skill.deleted',
          targetType: 'AgentSkill',
          targetId: id,
          detail: { affectedRuns: purged?.count ?? 0 },
        },
      });
      return { message: '技能已永久删除' };
    });
  }
  private async updateContent<T>(update: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.p.db.$transaction(update, { timeout: 15000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') fail('技能标识已存在', 409);
        if (error.code === 'P2010' && error.meta?.code === '55006')
          fail('仍有任务正在使用该技能，请等任务结束后再操作', 409);
        if (error.code === 'P2034' || (error.code === 'P2010' && error.meta?.code === '55P03'))
          fail('技能或相关任务正在更新，请稍后再试', 409);
      }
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
    return skillView(row);
  }
  async export(id: string) {
    const skill = await this.get(id);
    return { fileName: skill.code + '.md', markdown: exportSkillMarkdown(skill.config) };
  }
  async userList(userId: string, query: { page: number; search: string; category: string }) {
    const preferences = await this.p.db.userAgentSkill.findMany({ where: { userId } });
    const chosen = preferences.filter((p) => p.enabled).map((p) => p.skillId);
    const skills = await this.p.db.agentSkill.findMany({
      where: { enabled: true },
      orderBy: [{ code: 'asc' }],
    });
    const all = skills.map((s) => {
      const config = readSkillDefinition(s.config);
      const preference = preferences.find((p) => p.skillId === s.id);
      return {
        id: s.id,
        code: s.code,
        name: config.name,
        description: config.description,
        category: config.category,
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
  async publicList() {
    const [skills, published] = await Promise.all([
      this.p.db.agentSkill.findMany({
        where: { enabled: true },
        orderBy: [{ code: 'asc' }],
      }),
      this.p.published(),
    ]);
    return {
      items: skills.map((s) => {
        const config = readSkillDefinition(s.config);
        return {
          id: s.id,
          code: s.code,
          name: config.name,
          description: config.description,
          category: config.category,
          autoSelectable: s.autoSelectable,
        };
      }),
      total: skills.length,
      maxSkills: published?.config.maxSkills ?? 2,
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
      if (!skill || (q.enabled && !skill.enabled)) fail('技能已停用或不存在', 409);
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
      where: { id: { in: ids }, enabled: true },
    });
    if (skills.length !== ids.length) fail('所选技能已停用或不存在，请更新技能选择', 409);
    if (ids.length > (config.maxSkills ?? 2)) fail('所选技能超过本批次数量上限', 400);
    return ids.map((id) => this.entry(skills.find((skill) => skill.id === id)!));
  }
  private entry(skill: AgentSkill, limit?: number): SkillManifest {
    const definition = readSkillDefinition(skill.config);
    return {
      id: skill.id,
      versionId: skill.contentId,
      name: definition.name,
      description: definition.description,
      applicability: definition.applicability.slice(0, limit),
      exclusions: definition.exclusions.slice(0, limit),
    };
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
      SELECT s.id, s."contentId" AS "versionId", s.code, s.config->>'name' AS name,
        COALESCE(s.config->>'description', '') AS description,
        COALESCE(s.config->>'category', '') AS category,
        COALESCE(s.config->>'applicability', '') AS applicability,
        s.config->'keywords' AS keywords
      FROM "AgentSkill" s
      WHERE s.enabled AND s."autoSelectable"
    `;
    const ranked = skills
      .map((s) => ({ ...s, score: matchScore({ ...s, keywords: s.keywords ?? [] }, query) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.code.localeCompare(b.code))
      .slice(0, Math.max(6, config.maxSkills ?? 2));
    if (!ranked.length) return [];

    const locked = await tx.$queryRaw<AgentSkill[]>`
      SELECT * FROM "AgentSkill"
      WHERE id IN (${Prisma.join(ranked.map((s) => Prisma.sql`${s.id}::uuid`))})
        AND enabled AND "autoSelectable"
      ORDER BY id FOR SHARE
    `;
    return ranked.flatMap((candidate) => {
      const skill = locked.find(
        (row) => row.id === candidate.id && row.contentId === candidate.versionId,
      );
      return skill ? [this.entry(skill, 180)] : [];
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
    if (run.skillContextPurged) fail(retiredSkillMessage, 409);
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
  private payload(config: SkillDefinition) {
    return {
      code: config.code,
      name: config.name,
      description: config.description,
      tools: config.tools,
      instructions: skillInstructions(config),
    };
  }
  async load(
    run: AgentRun,
    lease: string,
    step: AgentStep,
    request: z.infer<typeof capabilitySchemas.load_skill>,
    maximum: number,
  ) {
    const automatic = run.skillSelectionVersion === automaticSkillSelectionVersion;
    if (run.skillSelectionVersion !== 2 && !automatic) fail('请重新选择技能并发送新消息', 409);
    const manifest = this.manifest(run);
    const versionIds = request.versionIds ?? [request.versionId!];
    const candidates = versionIds.map((versionId) => {
      const candidate = manifest.find((v) => v.versionId === versionId);
      if (!candidate) fail('技能不在本批次候选目录中', 403);
      return candidate;
    });
    return this.p.write(run, lease, async (tx) => {
      const ids = candidates.map((candidate) => candidate.id).sort();
      for (const id of ids)
        await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR SHARE`;
      const available = await tx.agentSkill.findMany({
        where: {
          id: { in: ids },
          enabled: true,
          ...(automatic ? { autoSelectable: true } : {}),
        },
      });
      const loaded = new Set(
        (
          await tx.agentRunSkill.findMany({ where: { runId: run.id }, select: { skillId: true } })
        ).map((skill) => skill.skillId),
      );
      const toAdd: Prisma.AgentRunSkillCreateManyInput[] = [];
      const unavailable: { skillVersionId: string; status: 'UNAVAILABLE'; message: string }[] = [];
      const toRead = candidates.filter((candidate) => {
        const skillVersionId = candidate.versionId;
        if (
          !available.some(
            (skill) => skill.id === candidate.id && skill.contentId === skillVersionId,
          )
        ) {
          if (!automatic) fail('技能已停用', 409);
          unavailable.push({
            skillVersionId,
            status: 'UNAVAILABLE',
            message: '该技能已不可自动选用，请继续处理任务',
          });
          return false;
        }
        if (loaded.has(candidate.id)) return true;
        if (loaded.size >= maximum) {
          if (!automatic) fail('已达到本批次技能数量上限', 429);
          unavailable.push({
            skillVersionId,
            status: 'UNAVAILABLE',
            message: '已达到本批次技能数量上限',
          });
          return false;
        }
        loaded.add(candidate.id);
        toAdd.push({ runId: run.id, userId: run.userId, skillId: candidate.id, skillVersionId });
        return true;
      });
      const skills = toRead.map(({ versionId }) => ({
        skillVersionId: versionId,
        config: this.payload(
          readSkillDefinition(available.find((skill) => skill.contentId === versionId)!.config),
        ),
      }));
      if (toAdd.length) {
        await tx.agentRunSkill.createMany({ data: toAdd });
      }
      const result = request.versionId ? (skills[0] ?? unavailable[0]!) : { skills, unavailable };
      await tx.agentStep.update({
        where: { id: step.id },
        data: { status: 'SUCCEEDED', encryptedOutput: this.p.seal(step.id, result) },
      });
      await this.p.touch(tx, run.taskId);
      return result;
    });
  }
  async guard(tx: Prisma.TransactionClient, run: AgentRun, tool?: string) {
    if (run.skillContextPurged) fail(retiredSkillMessage, 409);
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
    if (
      loaded.some(
        (entry) =>
          !skills.some(
            (skill) => skill.id === entry.skillId && skill.contentId === entry.skillVersionId,
          ),
      )
    )
      fail('本批次使用的技能已停用或更新，请发送新的要求继续', 409);
    if (
      !tool ||
      tool === 'planner' ||
      agentFrameworkTools.some((name) => name === tool) ||
      ['read_profile', 'find_materials', 'read_creation', 'get_job_result'].includes(tool)
    )
      return;
    if (!skills.some((skill) => readSkillDefinition(skill.config).tools.includes(tool)))
      fail('当前技能未开放此业务工具', 403);
  }
}
