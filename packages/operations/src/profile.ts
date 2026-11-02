import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { decryptSecret } from '../../security/src';

// One authoritative personal profile is shared by all three creation entry points.
export async function readOperationsProfile(
  db: PrismaClient | Prisma.TransactionClient,
  key: string,
  userId: string,
) {
  const p = await db.operationsProfile.findUnique({ where: { userId } });
  return {
    facts: p
      ? z
          .string()
          .parse(
            JSON.parse(
              decryptSecret(p.encryptedFacts, key, 'operations:profile:' + userId + ':v1'),
            ),
          )
      : '',
    revision: p?.revision ?? 0,
  };
}
