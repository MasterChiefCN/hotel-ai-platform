import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';

// CI 使用真实 PostgreSQL；本地无 Docker 时执行同一 SQL 迁移到 PGlite。
describe('PostgreSQL 数据完整性', () => {
  let pg: Client | undefined;
  let embedded: PGlite | undefined;
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const query = async (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  const userA = randomUUID();
  const userB = randomUUID();
  const grantId = randomUUID();
  const modelId = randomUUID();
  const futureOnlyModelId = randomUUID();
  const requestId = randomUUID();
  const sceneRequestId = randomUUID();
  const legacyProductId = randomUUID();
  const legacyRedemptionId = randomUUID();
  const legacyPromoter = randomUUID();
  const legacyBuyer = randomUUID();
  const legacyPromotionOrder = randomUUID();
  const legacyPlanId = randomUUID();
  const legacySaleOrderId = randomUUID();
  const legacySubscriptionId = randomUUID();
  const legacyPeriods = Array.from({ length: 4 }, () => randomUUID());
  const imageRates = (creditsPerImage: string) => ({
    schemaVersion: 2,
    kind: 'image-generation',
    creditsPerImage,
  });

  async function seedLegacyModelPrices() {
    const [providerId, providerModelId, oldPriceId] = Array.from({ length: 3 }, () => randomUUID());
    await query(
      `INSERT INTO "User" (id, username, "passwordHash", "updatedAt")
      VALUES ($1, 'legacy_price_user', 'hash', now())`,
      [userA],
    );
    await query(
      `INSERT INTO "PlatformModel" (id, slug, name, kind)
      VALUES ($1, 'legacy-prices', 'Legacy prices', 'image-generation'),
             ($2, 'future-price', 'Future price', 'image-generation')`,
      [modelId, futureOnlyModelId],
    );
    await query(
      `INSERT INTO "ModelPriceVersion" (id, "platformModelId", version, "creditRates", "effectiveAt")
      VALUES ($1, $2, 1, $3, now() - interval '2 days'),
             ($4, $2, 2, $5, now() - interval '1 day'),
             ($6, $2, 3, $7, now() + interval '1 day'),
             ($8, $9, 1, $7, now() + interval '1 day')`,
      [
        oldPriceId,
        modelId,
        imageRates('1.00'),
        randomUUID(),
        imageRates('2.00'),
        randomUUID(),
        imageRates('3.00'),
        randomUUID(),
        futureOnlyModelId,
      ],
    );
    await query(
      `INSERT INTO "AiRequest" (id, "userId", "platformModelId", "priceVersionId", "idempotencyKey", "payloadHash")
      VALUES ($1, $2, $3, $4, 'legacy-regular', repeat('a', 64)),
             ($5, $2, $3, $4, 'legacy-scene', repeat('b', 64))`,
      [requestId, userA, modelId, oldPriceId, sceneRequestId],
    );
    await query(
      `INSERT INTO "Provider" (id, name, "baseUrl", "encryptedApiKey")
      VALUES ($1, 'Legacy provider', 'https://example.com/v1', 'encrypted')`,
      [providerId],
    );
    await query(
      `INSERT INTO "ProviderModel" (id, "providerId", "upstreamId", protocol, capabilities)
      VALUES ($1, $2, 'legacy-image', 'images_generations', '["image-generation"]')`,
      [providerModelId, providerId],
    );
    await query(
      `INSERT INTO "AiAttempt" (id, "userId", "requestId", "providerModelId", sequence, "routeSnapshot")
      VALUES ($1, $2, $3, $4, 1, $5)`,
      [
        randomUUID(),
        userA,
        sceneRequestId,
        providerModelId,
        { priceSource: 'visual-free', creditRates: imageRates('4.00') },
      ],
    );
  }

  async function seedLegacyPromotion() {
    const planId = randomUUID();
    const versionId = randomUUID();
    await query(
      `INSERT INTO "User" (id, username, "passwordHash", "updatedAt")
       VALUES ($1, 'legacy_promoter', 'hash', now()), ($2, 'legacy_buyer', 'hash', now())`,
      [legacyPromoter, legacyBuyer],
    );
    await query(
      `INSERT INTO "PromotionReferral" ("buyerId", "directId", "indirectId")
       VALUES ($1, $2, NULL), ($3, $1, $2)`,
      [legacyPromoter, userA, legacyBuyer],
    );
    await query(
      `INSERT INTO "PromotionRule" (revision, enabled, "directBps", "indirectBps", "manualEnabled", "holdHours")
       VALUES (1, true, 2000, 1000, true, 48)`,
    );
    await query(`INSERT INTO "Plan" (id, code, name) VALUES ($1, 'legacy_promo', '旧套餐')`, [
      planId,
    ]);
    await query(
      `INSERT INTO "PlanVersion" (id, "planId", version, "periodCredits", "priceMinor", entitlements)
       VALUES ($1, $2, 1, 1000, 10000, '{}')`,
      [versionId, planId],
    );
    await query(
      `INSERT INTO "Order" (id, "userId", "planVersionId", "orderNo", "amountMinor", "idempotencyKey", "startsAt", "endsAt", "expiresAt")
       VALUES ($1, $2, $3, 'LEGACY-PROMOTION', 10000, 'legacy-promotion', now(), now() + interval '30 days', now() + interval '1 day')`,
      [legacyPromotionOrder, legacyBuyer, versionId],
    );
    await query(`INSERT INTO "PromotionOrder" ("orderId", "ruleRevision") VALUES ($1, 1)`, [
      legacyPromotionOrder,
    ]);
    await query(
      `INSERT INTO "PromotionReward" ("orderId", level, "userId", "rateBps")
       VALUES ($1, 1, $2, 2000), ($1, 2, $3, 1000)`,
      [legacyPromotionOrder, legacyPromoter, userA],
    );
  }

  async function seedLegacySubscription() {
    const buyer = randomUUID();
    const saleBuyer = randomUUID();
    const versions = Array.from({ length: 3 }, () => randomUUID());
    await query(
      `INSERT INTO "User" (id, username, "passwordHash", "updatedAt")
       VALUES ($1, 'legacy_subscription', 'hash', now()), ($2, 'legacy_sale_buyer', 'hash', now())`,
      [buyer, saleBuyer],
    );
    await query('INSERT INTO "CreditAccount" ("userId") VALUES ($1)', [buyer]);
    await query(
      `INSERT INTO "Plan" (id, code, name, enabled) VALUES ($1, 'legacy_terms', '旧套餐名称', true)`,
      [legacyPlanId],
    );
    await query(
      `INSERT INTO "PlanVersion"
         (id, "planId", version, "periodCredits", "priceMinor", "materialQuotaBytes", entitlements,
          "salePriceMinor", "saleStartsAt", "saleEndsAt", "showCompareAtPrice")
       VALUES ($1, $4, 1, 10000, 9900, 10737418240, '{"schemaVersion":1,"displayBenefits":["旧权益"]}',
               7900, '2026-12-01T00:00Z', '2026-12-02T00:00Z', false),
              ($2, $4, 2, 20000, 10900, 5368709120, '{"schemaVersion":1}', NULL, NULL, NULL, false),
              ($3, $4, 3, 30000, 12900, NULL, '{"schemaVersion":1}',
               8900, '2026-12-10T00:00Z', '2026-12-11T00:00Z', true)`,
      [...versions, legacyPlanId],
    );
    await query(
      `INSERT INTO "Subscription" (id, "userId", "planVersionId", "startedAt", "paidThrough")
       VALUES ($1, $2, $3, '2026-11-30T00:00Z', '2027-01-29T00:00Z')`,
      [legacySubscriptionId, buyer, versions[0]],
    );
    await query(
      `INSERT INTO "SubscriptionPeriod"
         (id, "userId", "subscriptionId", "planVersionId", "startsAt", "endsAt", "terminatedAt", "voidedAt")
       VALUES ($1, $5, $6, $7, '2026-10-31T00:00Z', '2026-11-30T00:00Z', '2026-11-20T00:00Z', NULL),
              ($2, $5, $6, $7, '2026-11-30T00:00Z', '2026-12-30T00:00Z', NULL, NULL),
              ($3, $5, $6, $8, '2026-12-30T00:00Z', '2027-01-29T00:00Z', NULL, NULL),
              ($4, $5, $6, $8, '2026-12-30T00:00Z', '2027-01-29T00:00Z', NULL, '2026-12-02T00:00Z')`,
      [...legacyPeriods, buyer, legacySubscriptionId, ...versions.slice(0, 2)],
    );
    for (const [index, periodId] of legacyPeriods.entries()) {
      await query(
        `INSERT INTO "CreditGrant" (id, "userId", "periodId", source, "sourceKey", amount, remaining, "validFrom", "expiresAt")
         SELECT $1, "userId", id, 'SUBSCRIPTION', id::text, $3, $3, "startsAt", "endsAt"
         FROM "SubscriptionPeriod" WHERE id = $2`,
        [randomUUID(), periodId, index < 2 ? 10000 : 20000],
      );
    }
    await query(
      `INSERT INTO "Order" (id, "userId", "planVersionId", "orderNo", "amountMinor", "idempotencyKey",
         "createdAt", "startsAt", "endsAt", "expiresAt")
       VALUES ($1, $2, $3, 'LEGACY-SALE', 7900, 'legacy-sale',
               '2026-12-01T00:01Z', '2026-12-01T00:01Z', '2026-12-31T00:01Z', '2026-12-01T00:31Z')`,
      [legacySaleOrderId, saleBuyer, versions[0]],
    );
  }

  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      // 每次运行独立 schema，绝不重建 public。
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    } else embedded = new PGlite();
    for (const file of await migrationFolders()) {
      if (file === '202611230008_current_model_prices') await seedLegacyModelPrices();
      if (file === '202611240004_direct_promotion') await seedLegacyPromotion();
      if (file === '202611240006_current_plans') await seedLegacySubscription();
      if (file === '202611240007_current_promotion_rule')
        await query(
          `INSERT INTO "PromotionRule" (revision, enabled, "directBps", "manualEnabled", "holdHours")
           VALUES (3, false, 4500, false, 12)`,
        );
      if (file === '202611240001_promotion_product_image_storage')
        await query(
          `INSERT INTO "PromotionProduct" (id, name, "pointCost", "cashMinor", image, "updatedAt")
          VALUES ($1, '旧现金奖励', 100, 100, decode('deada1', 'hex'), now())`,
          [legacyProductId],
        );
      if (file === '202611240008_promotion_subscription_mall') {
        await query('INSERT INTO "PromotionAccount" ("userId") VALUES ($1)', [userA]);
        await query(
          `INSERT INTO "PromotionRedemption" (id, "userId", "productId", "productRevision", "productName",
              "pointCost", "cashMinor", "requestId", "encryptedAccount", "maskedAccount", "updatedAt")
            VALUES ($1, $2, $3, 1, '旧现金奖励', 100, 100, repeat('a', 32), 'existing', '••••abc', now())`,
          [legacyRedemptionId, userA, legacyProductId],
        );
      }
      if (file === '202612220002_login_methods')
        await query(
          `UPDATE "User" SET "phone" = '+8613800138000', "phoneVerifiedAt" = now() WHERE id = $1`,
          [userA],
        );
      if (file === '202612290001_persistent_sessions')
        await query(
          `INSERT INTO "Session" (id, "userId", "tokenHash", "expiresAt")
           VALUES ($1, $2, repeat('a', 64), now() - interval '1 day'),
                  ($3, $2, repeat('b', 64), now() + interval '1 day')`,
          [randomUUID(), userA, randomUUID()],
        );
      const sql = await readFile(`prisma/migrations/${file}/migration.sql`, 'utf8');
      if (pg) await pg.query(sql);
      else await embedded!.exec(sql);
    }
    await query(
      'INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,$2,\'hash\',now())',
      [userB, 'user_b'],
    );
    await query('INSERT INTO "CreditAccount" ("userId") VALUES ($1), ($2)', [userA, userB]);
    await query(
      'INSERT INTO "CreditGrant" (id,"userId",source,"sourceKey",amount,remaining,"validFrom","expiresAt") VALUES ($1,$2,\'MANUAL\',\'initial\',100,100,now(),now()+interval \'1 month\')',
      [grantId, userA],
    );
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('成功创建全部基础表', async () => {
    const result = await query(
      'SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = current_schema()',
    );
    expect(result.rows[0]?.count).toBe(117);
  });

  it('升级时保留已验证手机号用户的登录入口', async () => {
    const result = await query(
      `SELECT "phoneLoginEnabled", "emailLoginEnabled", "loginMethodsRevision"
       FROM "PlatformSettings" WHERE id = 'default'`,
    );
    expect(result.rows[0]).toEqual({
      phoneLoginEnabled: true,
      emailLoginEnabled: true,
      loginMethodsRevision: 0,
    });
  });

  it('升级保留旧会话原期限，允许新会话不设到期时间', async () => {
    const legacy = await query(
      `SELECT "expiresAt" < now() AS expired FROM "Session" ORDER BY "expiresAt"`,
    );
    expect(legacy.rows).toEqual([{ expired: true }, { expired: false }]);
    const persistent = await query(
      `INSERT INTO "Session" (id, "userId", "tokenHash") VALUES ($1, $2, repeat('c', 64))
       RETURNING "expiresAt"`,
      [randomUUID(), userA],
    );
    expect(persistent.rows[0]).toEqual({ expiresAt: null });
  });

  it('拒绝视频工具不存在的时长价格和负数积分', async () => {
    await expect(
      query(`UPDATE "VideoToolSettings" SET "credits5" = 100 WHERE id = 'room'`),
    ).rejects.toThrow(/VideoToolSettings_valid_prices/);
    await expect(
      query(`UPDATE "VideoToolSettings" SET "credits10" = -1 WHERE id = 'room'`),
    ).rejects.toThrow(/VideoToolSettings_valid_prices/);
  });

  it('套餐迁移仅留下最新配置，旧优惠订单和各期锁定的权益按原引用回填', async () => {
    expect(
      (
        await query(
          `SELECT revision, "priceMinor"::text, "periodCredits"::text, "salePriceMinor"::text,
               "materialQuotaBytes"::text, "showCompareAtPrice"
        FROM "Plan" WHERE id = $1`,
          [legacyPlanId],
        )
      ).rows,
    ).toEqual([
      {
        revision: 3,
        priceMinor: '12900',
        periodCredits: '30000',
        salePriceMinor: '8900',
        materialQuotaBytes: null,
        showCompareAtPrice: true,
      },
    ]);
    expect(
      (
        await query(
          `SELECT "planId", "planRevision", "planName", "amountMinor"::text, "regularPriceMinor"::text,
               "periodCredits"::text, "materialQuotaBytes"::text, entitlements, status
        FROM "Order" WHERE id = $1`,
          [legacySaleOrderId],
        )
      ).rows,
    ).toEqual([
      {
        planId: legacyPlanId,
        planRevision: 1,
        planName: '旧套餐名称',
        amountMinor: '7900',
        regularPriceMinor: '9900',
        periodCredits: '10000',
        materialQuotaBytes: '10737418240',
        entitlements: { schemaVersion: 1, displayBenefits: ['旧权益'] },
        status: 'PENDING',
      },
    ]);
    const periods = await query(
      `SELECT p.id, p."planId", p."planRevision", p."periodCredits"::text, p."materialQuotaBytes"::text,
               g.amount::text, p."terminatedAt" IS NOT NULL AS terminated, p."voidedAt" IS NOT NULL AS voided
        FROM "SubscriptionPeriod" p JOIN "CreditGrant" g ON g."periodId" = p.id
        WHERE p."subscriptionId" = $1 ORDER BY p."startsAt", voided`,
      [legacySubscriptionId],
    );
    expect(periods.rows).toEqual(
      legacyPeriods.map((id, index) => ({
        id,
        planId: legacyPlanId,
        planRevision: index < 2 ? 1 : 2,
        periodCredits: index < 2 ? '10000' : '20000',
        amount: index < 2 ? '10000' : '20000',
        materialQuotaBytes: index < 2 ? '10737418240' : '5368709120',
        terminated: index === 0,
        voided: index === 3,
      })),
    );
    await expect(
      query('UPDATE "Order" SET "periodCredits" = 30000 WHERE id = $1', [legacySaleOrderId]),
    ).rejects.toThrow(/immutable order snapshot/);
    await expect(
      query('UPDATE "SubscriptionPeriod" SET "materialQuotaBytes" = NULL WHERE id = $1', [
        legacyPeriods[2],
      ]),
    ).rejects.toThrow(/immutable subscription period terms/);
  });
  it('推广迁移只保留当前配置，旧订单保留原始结算条件和奖励，新增归因和奖励仍限一级', async () => {
    const rules = await query(
      `SELECT id, revision, enabled, "directBps", "manualEnabled", "holdHours" FROM "PromotionRule"`,
    );
    expect(rules.rows).toEqual([
      {
        id: 'default',
        revision: 3,
        enabled: false,
        directBps: 4500,
        manualEnabled: false,
        holdHours: 12,
      },
    ]);
    expect(
      (
        await query(`SELECT "indirectId" FROM "PromotionReferral" WHERE "buyerId" = $1`, [
          legacyBuyer,
        ])
      ).rows,
    ).toEqual([{ indirectId: userA }]);
    const historicReward = await query(
      `UPDATE "PromotionReward" SET credited = 1000 WHERE "orderId" = $1 AND level = 2
       RETURNING "userId", "rateBps", credited::text`,
      [legacyPromotionOrder],
    );
    expect(historicReward.rows).toEqual([{ userId: userA, rateBps: 1000, credited: '1000' }]);
    expect(
      (
        await query(
          `SELECT "manualEnabled", "holdHours" FROM "PromotionOrder" WHERE "orderId" = $1`,
          [legacyPromotionOrder],
        )
      ).rows,
    ).toEqual([{ manualEnabled: true, holdHours: 48 }]);
    await expect(
      query(
        `UPDATE "PromotionOrder" SET "holdHours" = 12, "manualEnabled" = false WHERE "orderId" = $1`,
        [legacyPromotionOrder],
      ),
    ).rejects.toThrow(/immutable promotion order snapshot/);
    await expect(
      query(`INSERT INTO "PromotionRule" (id, revision, enabled, "directBps", "manualEnabled", "holdHours")
             VALUES ('extra', 0, true, 2000, true, 48)`),
    ).rejects.toThrow(/promotion_rule_singleton/);
    await expect(
      query(`UPDATE "PromotionRule" SET "directBps" = 10001 WHERE id = 'default'`),
    ).rejects.toThrow(/promotion_rule_range/);
    await expect(
      query(
        `INSERT INTO "PromotionReferral" ("buyerId", "directId", "indirectId") VALUES ($1, $2, $3)`,
        [userB, legacyBuyer, legacyPromoter],
      ),
    ).rejects.toThrow(/promotion_referral_direct_only/);
    await expect(
      query(
        `INSERT INTO "PromotionReward" ("orderId", level, "userId", "rateBps") VALUES ($1, 2, $2, 1000)`,
        [legacyPromotionOrder, userB],
      ),
    ).rejects.toThrow(/new promotion rewards must be direct/);
  });
  it('商城图片存储迁移保留旧图片，并且每件商品只能有一种图片来源', async () => {
    expect(
      (
        await query(
          `SELECT encode(image, 'hex') AS image, "imageFileId" FROM "PromotionProduct" WHERE id = $1`,
          [legacyProductId],
        )
      ).rows[0],
    ).toEqual({ image: 'deada1', imageFileId: null });
    await expect(
      query('UPDATE "PromotionProduct" SET image = NULL WHERE id = $1', [legacyProductId]),
    ).rejects.toThrow(/promotion_product_image_source/);
    const fileId = randomUUID();
    const insert = `INSERT INTO "PromotionProductImage" (id, "storageDriver", bucket, region, "objectKey", sha256)
      VALUES ($1, 'local', 'local', 'local', $2, repeat('a', 64))`;
    await expect(query(insert, [fileId, 'hotel-ai/users/test.webp'])).rejects.toThrow(
      /promotion_product_image_location/,
    );
    await query(insert, [fileId, `hotel-ai/promotion-products/${fileId}.webp`]);
    await expect(
      query('UPDATE "PromotionProduct" SET "imageFileId" = $2 WHERE id = $1', [
        legacyProductId,
        fileId,
      ]),
    ).rejects.toThrow(/promotion_product_image_source/);
  });
  it('商城订阅迁移保留旧现金并约束商品、履约积分来源和组成员', async () => {
    expect(
      (
        await query(`SELECT kind, restricted, "planId" FROM "PromotionProduct" WHERE id = $1`, [
          legacyProductId,
        ])
      ).rows,
    ).toEqual([{ kind: 'CASH', restricted: false, planId: null }]);
    expect(
      (
        await query(
          `SELECT kind, status, "cashMinor", "encryptedAccount", "periodId"
      FROM "PromotionRedemption" WHERE id = $1`,
          [legacyRedemptionId],
        )
      ).rows,
    ).toEqual([
      {
        kind: 'CASH',
        status: 'PENDING',
        cashMinor: 100,
        encryptedAccount: 'existing',
        periodId: null,
      },
    ]);
    await expect(
      query('UPDATE "PromotionProduct" SET "cashMinor" = NULL WHERE id = $1', [legacyProductId]),
    ).rejects.toThrow(/promotion_product_valid/);
    await expect(
      query(
        `INSERT INTO "PromotionRedemption" (id, "userId", "productId", "productRevision", "productName",
          "pointCost", kind, "requestId", status, "periodId", "updatedAt")
        SELECT $1, "userId", $2, 1, '订阅兑换测试', 100, 'SUBSCRIPTION', repeat('b', 32),
          'FULFILLED', id, now()
        FROM "SubscriptionPeriod" WHERE id = $3`,
        [randomUUID(), legacyProductId, legacyPeriods[1]],
      ),
    ).rejects.toThrow(/subscription redemption must reference its issued grant/);
    await expect(
      query(
        `INSERT INTO "PromotionGroupMember" ("groupId", "userId")
        SELECT id, $1 FROM "PromotionUserGroup" WHERE "builtIn"`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/PromotionGroupMember_userId_fkey/);
    await expect(
      query(`UPDATE "PromotionRedemption" SET "cashMinor" = 200 WHERE id = $1`, [
        legacyRedemptionId,
      ]),
    ).rejects.toThrow(/immutable promotion redemption snapshot/);
  });
  it('升级只保留当前模型价格，同时保留普通和场景请求的锁价', async () => {
    expect(
      (await query(`SELECT "creditRates" FROM "PlatformModel" WHERE id = $1`, [modelId])).rows,
    ).toEqual([{ creditRates: imageRates('2.00') }]);
    expect(
      (await query(`SELECT "creditRates" FROM "PlatformModel" WHERE id = $1`, [futureOnlyModelId]))
        .rows,
    ).toEqual([{ creditRates: null }]);
    expect(
      (await query(`SELECT "creditRates" FROM "AiRequest" WHERE id = $1`, [requestId])).rows,
    ).toEqual([{ creditRates: imageRates('1.00') }]);
    expect(
      (await query(`SELECT "creditRates" FROM "AiRequest" WHERE id = $1`, [sceneRequestId])).rows,
    ).toEqual([{ creditRates: imageRates('4.00') }]);
    await expect(
      query(`UPDATE "AiRequest" SET "creditRates" = $1 WHERE id = $2`, [
        imageRates('2.00'),
        requestId,
      ]),
    ).rejects.toThrow('generation request snapshot is immutable');
    await expect(query(`SELECT 1 FROM "ModelPriceVersion"`)).rejects.toThrow(/does not exist/);
  });
  it('新环境没有组织或酒店表，数据库只允许两种用户角色', async () => {
    const retired = await query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()
       AND table_name IN ('Workspace', 'Membership', 'Hotel', 'HotelMembership', 'WorkspaceInvitation')`,
    );
    expect(retired.rows).toHaveLength(0);
    await expect(
      query('UPDATE "User" SET "platformRole" = \'OWNER\' WHERE id=$1', [userA]),
    ).rejects.toThrow();
  });
  it('助手Logo复合外键阻止跨用户或不存在的素材引用，允许解除关联而保留原文件', async () => {
    const id = randomUUID();
    await query(`INSERT INTO "Material" (id,"userId",source,name) VALUES ($1,$2,'UPLOAD','Logo')`, [
      id,
      userA,
    ]);
    await query(
      `INSERT INTO "AgentMemory" ("userId","encryptedPreferences","updatedAt","logoMaterialId") VALUES ($1,'ciphertext',now(),$2)`,
      [userA, id],
    );
    await expect(
      query(
        `INSERT INTO "AgentMemory" ("userId","encryptedPreferences","updatedAt","logoMaterialId") VALUES ($1,'ciphertext',now(),$2)`,
        [userB, id],
      ),
    ).rejects.toThrow('AgentMemory_logoMaterialId_userId_fkey');
    await expect(
      query(`UPDATE "AgentMemory" SET "logoMaterialId"=$1 WHERE "userId"=$2`, [
        randomUUID(),
        userA,
      ]),
    ).rejects.toThrow('AgentMemory_logoMaterialId_userId_fkey');
    await query(`UPDATE "AgentMemory" SET "logoMaterialId"=NULL WHERE "userId"=$1`, [userA]);
    expect((await query(`SELECT id FROM "Material" WHERE id=$1`, [id])).rows).toHaveLength(1);
  });
  it('发放来源幂等，拒绝重复发放', async () => {
    await expect(
      query(
        'INSERT INTO "CreditGrant" (id,"userId",source,"sourceKey",amount,remaining,"validFrom","expiresAt") VALUES ($1,$2,\'MANUAL\',\'initial\',100,100,now(),now()+interval \'1 month\')',
        [randomUUID(), userA],
      ),
    ).rejects.toThrow();
  });
  it('拒绝负数余额和超额冻结', async () => {
    await expect(
      query('UPDATE "CreditGrant" SET remaining=-1 WHERE id=$1', [grantId]),
    ).rejects.toThrow();
    await expect(
      query('UPDATE "CreditGrant" SET held=101 WHERE id=$1', [grantId]),
    ).rejects.toThrow();
  });
  it('数据库拒绝跨用户账本关联', async () => {
    await expect(
      query(
        'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'GRANT\',100,0,\'cross-tenant\',\'test\')',
        [randomUUID(), userB, grantId],
      ),
    ).rejects.toThrow();
  });
  it('账本只能追加，拒绝改写与删除', async () => {
    const id = randomUUID();
    await query(
      'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'GRANT\',100,0,\'grant-initial\',\'test\')',
      [id, userA, grantId],
    );
    await expect(
      query('UPDATE "CreditLedger" SET reason=\'rewritten\' WHERE id=$1', [id]),
    ).rejects.toThrow('immutable');
    await expect(query('DELETE FROM "CreditLedger" WHERE id=$1', [id])).rejects.toThrow(
      'immutable',
    );
  });
  it('拒绝不符合流水类型的资金变化', async () => {
    await expect(
      query(
        'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'HOLD\',-1,1,\'bad-hold\',\'test\')',
        [randomUUID(), userA, grantId],
      ),
    ).rejects.toThrow();
  });
  it('归一化邮箱保证大小写唯一语义', async () => {
    await expect(
      query(
        'INSERT INTO "User" (id,username,email,"passwordHash","updatedAt") VALUES ($1,\'upper_user\',\'UPPER@example.com\',\'hash\',now())',
        [randomUUID()],
      ),
    ).rejects.toThrow();
  });
  it('找回密码用途必须绑定账号与密码摘要，拒绝未知用途及负数投递次数', async () => {
    const sql = `INSERT INTO "EmailVerification" (id,email,purpose,"userId","credentialHash","policyVersion","codeHash","expiresAt")
      VALUES ($1,'recover@example.test',$2,$3,$4,1,'hash',now()+interval '10 minutes')`;
    const id = 'a'.repeat(64);
    await expect(query(sql, [id, 'RESET_PASSWORD', null, null])).rejects.toThrow();
    await expect(query(sql, [id, 'UNRECOGNIZED', userA, 'b'.repeat(64)])).rejects.toThrow();
    await query(sql, [id, 'RESET_PASSWORD', userA, 'b'.repeat(64)]);
    await expect(
      query(
        `INSERT INTO "OutboxEvent" (id,topic,"dedupeKey",payload,attempts) VALUES ($1,'test','negative','{}',-1)`,
        [randomUUID()],
      ),
    ).rejects.toThrow();
  });
});
