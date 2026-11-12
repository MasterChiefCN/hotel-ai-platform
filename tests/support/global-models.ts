import type { PrismaClient } from '@prisma/client';
// Explicit isolated-fixture configuration; production never infers a default from catalog order.
export async function configureTestModels(
  db: PrismaClient,
  selected?: { textModelId?: string | null; imageModelId?: string | null },
) {
  const models = await db.platformModel.findMany({
    where: { enabled: true },
    orderBy: { slug: 'asc' },
  });
  const values = selected ?? {
    textModelId: models.find((m) => m.kind === 'text')?.id ?? null,
    imageModelId: models.find((m) => m.kind === 'image-generation')?.id ?? null,
  };
  await db.platformSettings.update({
    where: { id: 'default' },
    data: { ...values, generationRevision: { increment: 1 } },
  });
}
