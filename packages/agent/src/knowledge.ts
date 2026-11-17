import { createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  understandingSchema,
  type UnderstandingView,
} from '../../contracts/src/agent-capabilities';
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
