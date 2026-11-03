import type { AgentRun } from '@prisma/client';
import type { AgentMemoryView } from '../../contracts/src/agent';
import type { AgentPlatform } from './service';
import { submitSchema } from './config';

// Never recover cross-run tool calls, private planning, or facts from obsolete memory.
export async function taskHistory(p: AgentPlatform, run: AgentRun, memory: AgentMemoryView) {
  const prior = await p.db.agentRun.findMany({
    where: {
      taskId: run.taskId,
      userId: run.userId,
      createdAt: { lt: run.createdAt },
      memoryRevision: memory.revision,
      profileRevision: memory.profileRevision,
      steps: { none: { name: { in: ['update_profile', 'update_preferences'] } } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 16,
    select: { id: true, status: true, encryptedInput: true },
  });
  const recent = prior.slice(0, 6);
  const replies = recent.length
    ? await p.db.agentMessage.findMany({
        where: {
          userId: run.userId,
          taskId: run.taskId,
          role: 'assistant',
          OR: recent.map((r) => ({ key: { startsWith: r.id + ':' } })),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 120,
      })
    : [];
  let budget = 18000;
  const rounds = [];
  for (const r of recent) {
    const user = submitSchema.parse(p.open(r.id, r.encryptedInput)).message;
    if (budget < user.length) break;
    budget -= user.length;
    const reply = replies.find((m) => m.key.startsWith(r.id + ':'));
    const raw = reply ? p.open<string>(reply.id, reply.encryptedContent) : '';
    const maximum = Math.min(4000, budget);
    const assistant =
      maximum < 12
        ? ''
        : raw.length > maximum
          ? raw.slice(0, maximum - 12) + '…（历史回复已截短）'
          : raw;
    budget -= assistant.length;
    rounds.push({ user, assistant, status: r.status });
  }
  return {
    rounds: rounds.reverse(),
    earlier: prior
      .slice(rounds.length, rounds.length + 10)
      .map((r) => ({ runId: r.id, status: r.status })),
  };
}
