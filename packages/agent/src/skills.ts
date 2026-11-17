import { randomUUID } from 'node:crypto';
import { Prisma, type AgentRun } from '@prisma/client';
import { z } from 'zod';
import {
  skillSchema,
  type SkillDefinition,
  type SkillView,
} from '../../contracts/src/agent-capabilities';
import { checkChars, generationPolicy, runPolicy } from '../../generation/src/limits';
import { toolSchemas, enabledAgentTools } from './config';
import { fail, parse, type AgentPlatform } from './service';
import { builtinSkills } from './builtin-skills';
import { agentFrameworkTools } from '../../contracts/src/agent';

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
        currentVersionId: s.currentVersionId,
        draft: skillSchema.parse(s.draft),
        versions: (
          await this.p.db.agentSkillVersion.findMany({
            where: { skillId: s.id },
            orderBy: { version: 'desc' },
          })
        ).map((v) => ({
          id: v.id,
          version: v.version,
          config: skillSchema.parse(v.config),
          createdAt: v.createdAt.toISOString(),
        })),
      })),
    );
    return { items, total: await this.p.db.agentSkill.count(), page };
  }
  async preview(value: unknown) {
    const config = parse(skillSchema, value);
    await this.validate(config);
    const current = await this.p.published();
    const enabled = new Set<string>(
      current?.config.enabled ? enabledAgentTools(current.config) : [],
    );
    return {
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
      JSON.stringify({ skillVersionId: '00000000-0000-4000-8000-000000000000', config }),
      policy.limits.toolResultChars,
      '技能工具结果',
    );
  }
  async save(actorId: string, sessionId: string, body: unknown, id?: string, publish = false) {
    const q = parse(
      z.object({ revision: z.number().int().min(0), config: skillSchema }).strict(),
      body,
    );
    return this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      await this.validate(q.config, tx);
      if (id) await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE`;
      const old = id ? await tx.agentSkill.findUnique({ where: { id } }) : null;
      if (id && !old) fail('技能不存在', 404);
      if ((old?.revision ?? 0) !== q.revision) fail('技能已更新，请重新读取', 409);
      if (old && old.code !== q.config.code) fail('技能标识发布后不可修改', 409);
      const duplicate = await tx.agentSkill.findUnique({ where: { code: q.config.code } });
      if (duplicate && duplicate.id !== id) fail('技能标识已存在', 409);
      const skillId = id ?? randomUUID();
      if (!old)
        await tx.agentSkill.create({ data: { id: skillId, code: q.config.code, draft: q.config } });
      let currentVersionId = old?.currentVersionId ?? null;
      if (publish) {
        const previous = await tx.agentSkillVersion.findFirst({
          where: { skillId },
          orderBy: { version: 'desc' },
        });
        currentVersionId = (
          await tx.agentSkillVersion.create({
            data: { skillId, version: (previous?.version ?? 0) + 1, config: q.config },
          })
        ).id;
      }
      if (old || publish)
        await tx.agentSkill.update({
          where: { id: skillId },
          data: {
            draft: q.config,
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
      z.object({ revision: z.number().int().min(1), enabled: z.boolean() }).strict(),
      body,
    );
    await this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, actorId, sessionId, true);
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.agentSkill.findUnique({ where: { id } });
      if (!row || row.revision !== q.revision) fail('技能不存在或已更新', 409);
      if (q.enabled && !row.currentVersionId) fail('请先发布技能', 409);
      await tx.agentSkill.update({
        where: { id },
        data: { enabled: q.enabled, revision: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'agent.skill.toggled',
          targetType: 'AgentSkill',
          targetId: id,
          detail: { enabled: q.enabled },
        },
      });
    });
  }
  async importBuiltins(actorId: string, sessionId: string) {
    for (const config of builtinSkills) {
      if (!(await this.p.db.agentSkill.findUnique({ where: { code: config.code } })))
        await this.save(actorId, sessionId, { revision: 0, config }, undefined, true);
    }
    return this.list();
  }
  async catalog(tx: Prisma.TransactionClient, query: string): Promise<SkillManifest[]> {
    const skills = await tx.agentSkill.findMany({
      where: { enabled: true, currentVersionId: { not: null } },
    });
    const versions = await tx.agentSkillVersion.findMany({
      where: {
        id: { in: skills.flatMap((s) => (s.currentVersionId ? [s.currentVersionId] : [])) },
      },
    });
    const terms = [
      ...new Set(query.toLowerCase().match(/[\p{Script=Han}]{2}|[a-z0-9]{2,}/gu) ?? []),
    ];
    return versions
      .map((v) => {
        const c = skillSchema.parse(v.config);
        return {
          id: v.skillId,
          versionId: v.id,
          version: v.version,
          name: c.name,
          description: c.description,
          applicability: c.applicability,
          exclusions: c.exclusions,
        };
      })
      .sort((a, b) => {
        const score = (m: SkillManifest) =>
          terms.filter((t) => JSON.stringify(m).toLowerCase().includes(t)).length;
        return score(b) - score(a) || a.id.localeCompare(b.id);
      })
      .slice(0, 20);
  }
  manifest(run: AgentRun) {
    return run.skillCatalog ? manifestSchema.parse(run.skillCatalog) : [];
  }
  instructions(config: SkillDefinition) {
    const list = (values: string[]) => values.map((v) => '- ' + v).join('\n');
    return [
      `# ${config.name}`,
      config.description,
      `适用场景：${config.applicability}`,
      `不适用场景：${config.exclusions || '无额外限制'}`,
      '## 工作方法',
      config.instructions,
      '## 必要资料',
      list(config.requiredInputs),
      '## 可选资料',
      list(config.optionalInputs),
      '## 交付要求',
      list(config.deliverables),
      '## 检查项',
      list(config.checks),
      '## 示例',
      list(config.examples),
    ].join('\n\n');
  }
  async load(run: AgentRun, lease: string, versionId: string) {
    const candidate = this.manifest(run).find((v) => v.versionId === versionId);
    if (!candidate) fail('技能不在本批次候选目录中', 403);
    return this.p.write(run, lease, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${candidate.id}::uuid FOR SHARE`;
      const skill = await tx.agentSkill.findUnique({ where: { id: candidate.id } });
      if (!skill?.enabled) fail('技能已停用', 409);
      const version = await tx.agentSkillVersion.findUniqueOrThrow({ where: { id: versionId } });
      const config = skillSchema.parse(version.config);
      const loaded = await tx.agentRunSkill.findMany({ where: { runId: run.id } });
      const settings = this.p.runConfig(
        run,
        (await tx.agentConfigVersion.findUniqueOrThrow({ where: { id: run.configVersionId } }))
          .config,
      );
      const previous = loaded.find((s) => s.skillId === candidate.id);
      if (!previous && loaded.length >= (settings.maxSkills ?? 2))
        fail('已达到本批次技能数量上限', 429);
      const versions = await tx.agentSkillVersion.findMany({
        where: { id: { in: loaded.map((s) => s.skillVersionId) } },
      });
      const size =
        versions.reduce((n, v) => n + this.instructions(skillSchema.parse(v.config)).length, 0) +
        (previous ? 0 : this.instructions(config).length);
      checkChars(
        JSON.stringify({ skillVersionId: versionId, config }),
        runPolicy(run).limits.toolResultChars,
        '技能正文',
      );
      checkChars(
        'x'.repeat(size),
        settings.maxSkillChars === undefined ? 12000 : settings.maxSkillChars,
        '已加载技能合计',
      );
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
      return { skillVersionId: versionId, config };
    });
  }
  async guard(tx: Prisma.TransactionClient, run: AgentRun, tool?: string) {
    const loaded = await tx.agentRunSkill.findMany({
      where: { runId: run.id },
      orderBy: { skillId: 'asc' },
    });
    if (!loaded.length) return;
    for (const skill of loaded)
      await tx.$queryRaw`SELECT id FROM "AgentSkill" WHERE id=${skill.skillId}::uuid FOR SHARE`;
    const skills = await tx.agentSkill.findMany({
      where: { id: { in: loaded.map((s) => s.skillId) }, enabled: true },
    });
    if (skills.length !== loaded.length) fail('本批次使用的技能已停用，请发送新的要求继续', 409);
    if (!tool || tool === 'planner' || agentFrameworkTools.some((name) => name === tool)) return;
    const versions = await tx.agentSkillVersion.findMany({
      where: { id: { in: loaded.map((s) => s.skillVersionId) } },
    });
    if (!versions.some((v) => skillSchema.parse(v.config).tools.includes(tool)))
      fail('当前技能未开放此业务工具', 403);
  }
}
