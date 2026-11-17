import type { AgentRun } from '@prisma/client';
import type { AgentMemoryView } from '../../contracts/src/agent';
import type { AgentPlatform } from './service';
import { submitSchema } from './config';
import { runPolicy } from '../../generation/src/limits';

// Never recover cross-run tool calls, private planning, or facts from obsolete memory.
export async function taskHistory(p: AgentPlatform, run: AgentRun, memory: AgentMemoryView) {
  const { limits } = runPolicy(run);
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
    select: {
      id: true,
      status: true,
      encryptedInput: true,
      steps: { select: { requestId: true } },
    },
  });
  // Requests rejected before any upstream call are available through the message index, but
  // must not crowd out useful history or make an oversized-context failure self-perpetuating.
  const contextual = prior.filter((r) => r.steps.some((s) => s.requestId !== null));
  const recent =
    limits.historyTurns === null ? contextual : contextual.slice(0, limits.historyTurns);
  const replies = recent.length
    ? await p.db.agentMessage.findMany({
        where: {
          userId: run.userId,
          taskId: run.taskId,
          role: 'assistant',
          OR: recent.map((r) => ({ key: { startsWith: r.id + ':' } })),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      })
    : [];
  let budget = limits.historyChars ?? Infinity;
  const rounds = [];
  const included = new Set<string>();
  for (const r of recent) {
    const user = submitSchema.parse(p.open(r.id, r.encryptedInput)).message;
    if (budget < user.length) break;
    budget -= user.length;
    const reply = replies.find((m) => m.key.startsWith(r.id + ':'));
    const raw = reply ? p.open<string>(reply.id, reply.encryptedContent) : '';
    const maximum = Math.min(limits.historyReplyChars ?? Infinity, budget);
    const marker = '…（历史回复已截短）';
    const assistant =
      raw.length > maximum
        ? maximum > marker.length
          ? raw.slice(0, maximum - marker.length) + marker
          : raw.slice(0, maximum)
        : raw;
    budget -= assistant.length;
    rounds.push({ user, assistant, status: r.status });
    included.add(r.id);
  }
  return {
    rounds: rounds.reverse(),
    earlier: prior
      .filter((r) => !included.has(r.id))
      .map((r) => ({ runId: r.id, status: r.status })),
  };
}
