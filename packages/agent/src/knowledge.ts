import type { AgentPlatform } from './service';

export class AgentKnowledge {
  constructor(readonly p: AgentPlatform) {}
  async materials(userId: string, query: string, page: number) {
    const where = {
      userId,
      state: 'READY',
      ...(query ? { name: { contains: query, mode: 'insensitive' as const } } : {}),
    };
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
}
