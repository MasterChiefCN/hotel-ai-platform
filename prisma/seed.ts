import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
async function seed() {
  // 只创建禁用套餐和版本模板，不创建管理员、密码、渠道或付费订阅。
  await db.$transaction(async (tx) => {
    const plan = await tx.plan.upsert({
      where: { code: 'starter' },
      update: {},
      create: { code: 'starter', name: '基础套餐（配置模板）', enabled: false },
    });
    await tx.planVersion.upsert({
      where: { planId_version: { planId: plan.id, version: 1 } },
      update: {},
      create: {
        planId: plan.id,
        version: 1,
        monthlyCredits: 10000n,
        priceMinor: 0n,
        billingMonths: 1,
        concurrency: 2,
        entitlements: { schemaVersion: 1, allowedModelIds: [] },
      },
    });
  });
  console.log('已创建禁用的套餐模板。价格与模型权限需在业务模块中配置。');
}
seed()
  .catch(() => {
    console.error('初始化数据失败，请检查数据库连接。');
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
