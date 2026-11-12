import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AgentConfig } from '../../contracts/src/agent';
export type ModelDatabase = Prisma.TransactionClient | PrismaClient;
export const modelSnapshotSchema = z
  .object({ textModelId: z.uuid().nullable(), imageModelId: z.uuid().nullable() })
  .strict();
export async function globalModels(db: ModelDatabase) {
  const settings = await db.platformSettings.findUnique({ where: { id: 'default' } });
  return {
    textModelId: settings?.textModelId ?? null,
    imageModelId: settings?.imageModelId ?? null,
  };
}
export function applyModels(config: AgentConfig, snapshot: unknown): AgentConfig {
  const models = modelSnapshotSchema.parse(snapshot);
  return {
    ...config,
    plannerModelId: models.textModelId,
    copyModelId: models.textModelId,
    imageModelId: models.imageModelId,
  };
}
