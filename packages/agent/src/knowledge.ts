import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type AgentExperience, type Prisma } from '@prisma/client';
import {
  understandingSchema,
  type ExperienceView,
  type UnderstandingView,
} from '../../contracts/src/agent-capabilities';
import { lockAccount } from '../../billing/src/credits';
import { fail, parse, type AgentPlatform } from './service';

// User-scoped blind terms: never put private descriptions or remembered text into a plaintext index.
export function searchTerms(value: string) {
  const normalized = value.normalize('NFKC').toLowerCase();
  const terms = new Set(normalized.match(/[a-z0-9]{2,}/g) ?? []);
  for (const part of normalized.match(/[\p{Script=Han}]+/gu) ?? []) {
    if (part.length === 1) terms.add(part);
    for (let i = 0; i < part.length - 1; i++) terms.add(part.slice(i, i + 2));
  }
  return [...terms].slice(0, 2000);
}
export class AgentKnowledge {
  constructor(readonly p: AgentPlatform) {}
  hashes(userId: string, text: string) {
    return searchTerms(text).map((term) =>
      createHmac('sha256', this.p.engine.env.CHANNEL_ENCRYPTION_KEY)
        .update('agent-index:v1:' + userId + ':' + term)
        .digest('hex'),
    );
  }
  async view(row: AgentExperience): Promise<ExperienceView> {
    const [memory, task] = await Promise.all([
      this.p.memory(row.userId),
      this.p.db.agentTask.findFirst({
        where: { id: row.sourceTaskId, userId: row.userId, deletedAt: null },
      }),
    ]);
    return {
      id: row.id,
      revision: row.revision,
      ...this.p.open<{ title: string; content: string }>(
        'experience:' + row.id,
        row.encryptedContent,
      ),
      sourceMessageId: row.sourceMessageId,
      sourceTaskId: row.sourceTaskId,
      updatedAt: row.updatedAt.toISOString(),
      valid:
        !!task &&
        memory.revision === row.memoryRevision &&
        memory.profileRevision === row.profileRevision,
    };
  }
  async list(userId: string, page = 1) {
    const where = { userId, deletedAt: null };
    return {
      items: await Promise.all(
        (
          await this.p.db.agentExperience.findMany({
            where,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take: 20,
            skip: (page - 1) * 20,
          })
        ).map((r) => this.view(r)),
      ),
      total: await this.p.db.agentExperience.count({ where }),
      page,
    };
  }
  async search(userId: string, query: string) {
    const m = await this.p.memory(userId),
      hashes = this.hashes(userId, query);
    const rows = await this.p.db.agentExperience.findMany({
      where: {
        userId,
        deletedAt: null,
        memoryRevision: m.revision,
        profileRevision: m.profileRevision,
        tokenHashes: { hasSome: hashes },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const score = (tokens: string[]) => tokens.filter((t) => hashes.includes(t)).length;
    const ordered = rows.sort((a, b) => score(b.tokenHashes) - score(a.tokenHashes));
    const result: ExperienceView[] = [];
    for (const row of ordered) {
      const v = await this.view(row);
      if (v.valid) result.push(v);
      if (result.length >= 5) break;
    }
    return result;
  }
  async save(
    userId: string,
    sessionId: string,
    taskId: string,
    messageId: string,
    title: string,
    guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      await guard?.(tx);
      const task = await tx.agentTask.findFirst({ where: { id: taskId, userId, deletedAt: null } });
      const message = await tx.agentMessage.findFirst({ where: { id: messageId, taskId, userId } });
      if (!task || !message) fail('只能保存当前对话中的实际消息', 404);
      const existing = await tx.agentExperience.findUnique({
        where: { userId_sourceMessageId: { userId, sourceMessageId: messageId } },
      });
      if (existing?.deletedAt) fail('该条经验已删除，不能从旧消息恢复', 409);
      if (existing) return { id: existing.id };
      const memory = await this.p.memory(userId, tx),
        content = this.p.open<string>(message.id, message.encryptedContent);
      const sourceRun = await tx.agentRun.findFirst({
        where: { id: message.key.split(':')[0], userId, taskId },
      });
      if (
        !sourceRun ||
        sourceRun.memoryRevision !== memory.revision ||
        sourceRun.profileRevision !== memory.profileRevision
      )
        fail('来源使用了旧酒店资料，请先更新内容再保存', 409);
      const id = randomUUID();
      await tx.agentExperience.create({
        data: {
          id,
          userId,
          sourceTaskId: taskId,
          sourceMessageId: messageId,
          memoryRevision: memory.revision,
          profileRevision: memory.profileRevision,
          encryptedContent: this.p.seal('experience:' + id, { title, content }),
          tokenHashes: this.hashes(userId, title + '\n' + content),
        },
      });
      return { id };
    });
  }
  async edit(
    userId: string,
    sessionId: string,
    id: string,
    body: unknown,
    remove = false,
    guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    const q = parse(
      z
        .object({
          revision: z.number().int().min(1),
          title: z.string().trim().min(1).max(100).optional(),
          content: z.string().trim().min(1).max(20000).optional(),
        })
        .strict(),
      body,
    );
    await this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      await guard?.(tx);
      const old = await tx.agentExperience.findFirst({ where: { id, userId, deletedAt: null } });
      if (!old || old.revision !== q.revision) fail('经验不存在或已更新', 409);
      const memory = await this.p.memory(userId, tx);
      if (!remove && q.title === undefined && q.content === undefined)
        fail('请提供要保存的经验内容', 400);
      if (
        !remove &&
        (old.memoryRevision !== memory.revision ||
          old.profileRevision !== memory.profileRevision) &&
        q.content === undefined
      )
        fail('资料已变化，请核对并提交完整经验内容', 409);
      const previous = this.p.open<{ title: string; content: string }>(
        'experience:' + id,
        old.encryptedContent,
      );
      const value = { title: q.title ?? previous.title, content: q.content ?? previous.content };
      await tx.agentExperience.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          ...(remove
            ? { deletedAt: new Date(), tokenHashes: [] }
            : {
                encryptedContent: this.p.seal('experience:' + id, value),
                tokenHashes: this.hashes(userId, value.title + '\n' + value.content),
                memoryRevision: memory.revision,
                profileRevision: memory.profileRevision,
              }),
        },
      });
    });
  }
  async understanding(userId: string, materialId: string): Promise<UnderstandingView | null> {
    if (!(await this.p.db.material.count({ where: { id: materialId, userId, state: 'READY' } })))
      fail('素材不存在或不可用', 404);
    const row = await this.p.db.materialUnderstanding.findFirst({ where: { materialId, userId } });
    return row
      ? {
          revision: row.revision,
          ...understandingSchema.parse(
            this.p.open('understanding:' + materialId, row.encryptedContent),
          ),
          source: row.source as 'AI' | 'MANUAL',
        }
      : null;
  }
  async setUnderstanding(
    userId: string,
    sessionId: string,
    materialId: string,
    body: unknown,
    requestId?: string,
  ) {
    const q = parse(understandingSchema.extend({ revision: z.number().int().min(0) }), body);
    return this.p.db.$transaction(async (tx) => {
      await this.p.engine.authorize(tx, userId, sessionId);
      await this.p.engine.materials.lock(tx, userId);
      await this.p.engine.materials.check(tx, userId, [materialId]);
      const old = await tx.materialUnderstanding.findUnique({ where: { materialId } });
      if (requestId) {
        const request = await tx.aiRequest.findFirst({
          where: { id: requestId, userId, status: 'SUCCEEDED' },
        });
        if (!request) fail('素材识别原请求尚未完成', 409);
        if (old?.requestId === requestId || (old && old.updatedAt > request.createdAt))
          return { saved: false, message: '保留最新素材描述' };
      } else if ((old?.revision ?? 0) !== q.revision) fail('素材描述已更新，请重新读取', 409);
      const value = { description: q.description, tags: [...new Set(q.tags)] };
      const data = {
        userId,
        encryptedContent: this.p.seal('understanding:' + materialId, value),
        tokenHashes: this.hashes(userId, value.tags.join(' ') + '\n' + value.description),
        source: requestId ? 'AI' : 'MANUAL',
        requestId: requestId ?? null,
      };
      await tx.materialUnderstanding.upsert({
        where: { materialId },
        create: { materialId, ...data },
        update: { ...data, revision: { increment: 1 } },
      });
      return { saved: true };
    });
  }
  async materials(userId: string, query: string, page: number) {
    if (!query) {
      const where = { userId, state: 'READY' };
      return {
        page,
        total: await this.p.db.material.count({ where }),
        items: await this.p.db.material.findMany({
          where,
          select: { id: true, name: true, source: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * 20,
          take: 20,
        }),
      };
    }
    const hashes = this.hashes(userId, query);
    const rows = await this.p.db.materialUnderstanding.findMany({
      where: { userId, tokenHashes: { hasSome: hashes } },
    });
    const ids = rows
      .sort(
        (a, b) =>
          b.tokenHashes.filter((t) => hashes.includes(t)).length -
          a.tokenHashes.filter((t) => hashes.includes(t)).length,
      )
      .map((r) => r.materialId);
    const materials = await this.p.db.material.findMany({
      where: {
        userId,
        state: 'READY',
        OR: [{ id: { in: ids } }, { name: { contains: query, mode: 'insensitive' } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const ranked = ids.flatMap((id) => {
      const m = materials.find((v) => v.id === id),
        row = rows.find((v) => v.materialId === id);
      return m && row
        ? [
            {
              id: m.id,
              name: m.name,
              source: m.source,
              ...understandingSchema.parse(
                this.p.open('understanding:' + id, row.encryptedContent),
              ),
            },
          ]
        : [];
    });
    const combined = [
      ...ranked,
      ...materials
        .filter((m) => !ids.includes(m.id))
        .map((m) => ({ id: m.id, name: m.name, source: m.source })),
    ];
    return { page, total: combined.length, items: combined.slice((page - 1) * 20, page * 20) };
  }
}
