import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
async function seed() {
  // 只创建禁用套餐和版本模板，不创建管理员、密码、渠道或付费订阅。
  await db.$transaction(async (tx) => {
    for (const template of [
      { code: 'starter', name: '入门套餐', priceMinor: 1500n, periodCredits: 10000n },
      { code: 'advanced', name: '进阶套餐', priceMinor: 3000n, periodCredits: 100000n },
    ]) {
      const plan = await tx.plan.upsert({
        where: { code: template.code },
        update: {},
        create: { code: template.code, name: template.name, enabled: false },
      });
      await tx.planVersion.upsert({
        where: { planId_version: { planId: plan.id, version: 1 } },
        update: {},
        create: {
          planId: plan.id,
          version: 1,
          periodCredits: template.periodCredits,
          priceMinor: template.priceMinor,
          billingDays: 30,
          concurrency: 2,
          entitlements: { schemaVersion: 1 },
        },
      });
    }
  });
  console.log('已创建禁用的入门/进阶套餐模板，可在后台审核并启用。');
}
seed()
  .catch(() => {
    console.error('初始化数据失败，请检查数据库连接。');
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
