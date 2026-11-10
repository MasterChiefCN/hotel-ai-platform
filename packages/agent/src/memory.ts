import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { GenerationEngine } from '../../generation/src/engine';
import { lockAccount } from '../../billing/src/credits';
import { BillingError } from '../../billing/src/calendar';
import { encryptSecret, decryptSecret } from '../../security/src';
import type { AgentMemoryView } from '../../contracts/src/agent';
import { memorySchema } from './config';
type Tx = Prisma.TransactionClient;
export const activeStates = ['QUEUED', 'RUNNING', 'WAITING_TOOL'];
function fail(message: string, status = 400): never {
  throw new BillingError(status, message);
}
export class HotelProfile {
  constructor(readonly engine: GenerationEngine) {}
  get db() {
    return this.engine.db;
  }
  private seal(id: string, value: unknown) {
    return encryptSecret(
      JSON.stringify(value),
      this.engine.env.CHANNEL_ENCRYPTION_KEY,
      'agent:' + id + ':v1',
    );
  }
  private open(id: string, value: string): unknown {
    return JSON.parse(
      decryptSecret(value, this.engine.env.CHANNEL_ENCRYPTION_KEY, 'agent:' + id + ':v1'),
    );
  }
  async read(userId: string, db: Tx | typeof this.db = this.db): Promise<AgentMemoryView> {
    const m = await db.agentMemory.findUnique({ where: { userId } });
    // Keep the original encryption purpose so migrated ciphertext remains readable.
    const facts = m?.encryptedFacts
      ? z
          .string()
          .parse(
            JSON.parse(
              decryptSecret(
                m.encryptedFacts,
                this.engine.env.CHANNEL_ENCRYPTION_KEY,
                'operations:profile:' + userId + ':v1',
              ),
            ),
          )
      : '';
    return {
      facts,
      logoMaterialId: m?.logoMaterialId ?? null,
      profileRevision: m?.profileRevision ?? 0,
      preferences: m
        ? z.array(z.string()).parse(this.open('memory:' + userId, m.encryptedPreferences))
        : [],
      revision: m?.revision ?? 0,
      onboardingDismissed: !!facts.trim() || !!m?.logoMaterialId || !!m?.onboardingDismissed,
    };
  }
  async save(userId: string, sessionId: string, body: unknown, sourceRunId?: string) {
    const parsed = memorySchema.safeParse(body);
    if (!parsed.success) fail('酒店资料参数无效，请检查输入');
    const q = parsed.data;
    await this.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const m = await this.read(userId, tx);
      if (m.profileRevision !== q.profileRevision || m.revision !== q.revision)
        fail('资料已更新，请重新读取后修改', 409);
      if (q.logoMaterialId && q.logoMaterialId !== m.logoMaterialId) {
        // Serialize selection with deletion; a saved Logo is a reference, not a new file.
        await this.engine.materials.lock(tx, userId);
        await this.engine.materials.check(tx, userId, [q.logoMaterialId]);
      }
      if (sourceRunId) {
        const r = await tx.agentRun.findFirst({
          where: { id: sourceRunId, userId, stopRequested: false, task: { deletedAt: null } },
        });
        if (!r || r.profileRevision !== q.profileRevision || r.memoryRevision !== q.revision)
          fail('资料已变化，请继续输入新要求', 409);
      }
      const encryptedFacts = encryptSecret(
        JSON.stringify(q.facts),
        this.engine.env.CHANNEL_ENCRYPTION_KEY,
        'operations:profile:' + userId + ':v1',
      );
      // Preserve the existing facts revision on preference-only/onboarding edits.
      const changed = m.facts !== q.facts;
      const profileRevision = q.profileRevision + (changed ? 1 : 0);
      await tx.agentMemory.upsert({
        where: { userId },
        create: {
          userId,
          logoMaterialId: q.logoMaterialId,
          encryptedFacts,
          profileRevision,
          encryptedPreferences: this.seal('memory:' + userId, q.preferences),
          onboardingDismissed: q.onboardingDismissed,
        },
        update: {
          encryptedFacts,
          logoMaterialId: q.logoMaterialId,
          profileRevision,
          encryptedPreferences: this.seal('memory:' + userId, q.preferences),
          onboardingDismissed: q.onboardingDismissed,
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
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'agent.memory.updated',
          targetType: 'User',
          targetId: userId,
          detail: {
            profileChanged: changed,
            logoChanged: m.logoMaterialId !== q.logoMaterialId,
            preferenceCount: q.preferences.length,
            source: sourceRunId ? 'conversation' : 'form',
            runId: sourceRunId ?? null,
          },
        },
      });
    });
    return this.read(userId);
  }
}
