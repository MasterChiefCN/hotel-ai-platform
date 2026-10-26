import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { migrationFolders } from '../support/migrations';
import { defaultImageSizes } from '../../packages/contracts/src/images';

it('追加迁移扩展旧参考图、默认自动及生成后结算，同时保留旧价格和冻结凭据', async () => {
  let pg: Client | undefined;
  let embedded: PGlite | undefined;
  const schema = `model_migration_${randomUUID().replaceAll('-', '')}`;
  const query = async (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  try {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    } else embedded = await PGlite.create();
    const migration = '202610260001_image_model_options';
    for (const folder of (await migrationFolders()).filter((folder) => folder < migration)) {
      const sql = await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8');
      if (pg) await pg.query(sql);
      else await embedded!.exec(sql);
    }
    const provider = randomUUID(),
      model = randomUUID();
    await query(
      `INSERT INTO "Provider" (id,name,"baseUrl","encryptedApiKey") VALUES ($1,'原渠道','https://api.example.com/v1','encrypted-fixture')`,
      [provider],
    );
    for (const [limit, protocol, imageTokenBudget] of [
      [4, 'chat_completions', 16384],
      [2, 'images_generations', 0],
    ] as const) {
      await query(
        `INSERT INTO "ProviderModel" (id,"providerId","upstreamId",protocol,"imageInput","maxReferenceImages","imageTokenBudget") VALUES ($1,$2,$3,$4,'auto',$5,$6)`,
        [randomUUID(), provider, `original-${limit}`, protocol, limit, imageTokenBudget],
      );
    }
    await query(
      `INSERT INTO "PlatformModel" (id,slug,name,kind) VALUES ($1,'original','旧图片','image-generation')`,
      [model],
    );
    const rates = {
      schemaVersion: 1,
      kind: 'image-generation',
      images: [{ size: '1024x1024', quality: 'low', credits: '5', editCredits: '9' }],
    };
    await query(
      `INSERT INTO "ModelPriceVersion" (id,"platformModelId",version,"creditRates","effectiveAt") VALUES ($1,$2,1,$3::jsonb,now())`,
      [randomUUID(), model, JSON.stringify(rates)],
    );
    const sql = await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8');
    if (pg) await pg.query(sql);
    else await embedded!.exec(sql);
    const models = await query(
      `SELECT "maxReferenceImages","imageSizes","defaultImageSize","imageInput",protocol FROM "ProviderModel" ORDER BY "upstreamId"`,
    );
    expect(models.rows).toEqual([
      {
        maxReferenceImages: 2,
        imageSizes: defaultImageSizes,
        defaultImageSize: 'auto',
        imageInput: 'auto',
        protocol: 'images_generations',
      },
      {
        maxReferenceImages: 9,
        imageSizes: defaultImageSizes,
        defaultImageSize: 'auto',
        imageInput: 'auto',
        protocol: 'chat_completions',
      },
    ]);
    expect((await query(`SELECT "creditRates" FROM "ModelPriceVersion"`)).rows).toEqual([
      { creditRates: rates },
    ]);
    expect(
      (
        await query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ProviderModel' AND column_name='imageTokenBudget'`,
        )
      ).rows,
    ).toEqual([]);
    // 继续验证第十四份升级；旧环境已有明确默认比例和正在等待的冻结请求。
    await query(`UPDATE "ProviderModel" SET "defaultImageSize"='1824x1024'`);
    const user = randomUUID(),
      req = randomUUID(),
      reservation = randomUUID(),
      grant = randomUUID();
    await query(
      `INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,'migration_user','fixture',now())`,
      [user],
    );
    await query(`INSERT INTO "CreditAccount" ("userId") VALUES ($1)`, [user]);
    await query(
      `INSERT INTO "CreditGrant" (id,"userId",source,"sourceKey",amount,remaining,held,"validFrom","expiresAt") VALUES ($1,$2,'TEST','old-grant',10,10,5,now()-interval '1 minute',now()+interval '1 day')`,
      [grant, user],
    );
    await query(
      `INSERT INTO "AiRequest" (id,"userId","platformModelId","priceVersionId","idempotencyKey","payloadHash") SELECT $1,$2,$3,id,'old-request',repeat('a',64) FROM "ModelPriceVersion"`,
      [req, user, model],
    );
    await query(
      `INSERT INTO "CreditReservation" (id,"userId","requestId",amount) VALUES ($1,$2,$3,5)`,
      [reservation, user, req],
    );
    await query(
      `INSERT INTO "ReservationAllocation" ("reservationId","grantId","userId",amount) VALUES ($1,$2,$3,5)`,
      [reservation, grant, user],
    );
    await query(
      `INSERT INTO "CreditLedger" (id,"userId","grantId","requestId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,$4,'HOLD',0,5,'old-hold','原冻结')`,
      [randomUUID(), user, grant, req],
    );
    const postpaid = await readFile(
      'prisma/migrations/202610260002_postpaid_generation/migration.sql',
      'utf8',
    );
    if (pg) await pg.query(postpaid);
    else await embedded!.exec(postpaid);
    expect(
      (
        await query(
          `SELECT "billingMode",status,amount::text,settled::text FROM "CreditReservation"`,
        )
      ).rows,
    ).toEqual([{ billingMode: 'RESERVED', status: 'HELD', amount: '5', settled: '0' }]);
    expect((await query(`SELECT remaining::text,held::text FROM "CreditGrant"`)).rows).toEqual([
      { remaining: '10', held: '5' },
    ]);
    expect((await query(`SELECT kind,"deltaHeld"::text FROM "CreditLedger"`)).rows).toEqual([
      { kind: 'HOLD', deltaHeld: '5' },
    ]);
    expect((await query(`SELECT DISTINCT "defaultImageSize" FROM "ProviderModel"`)).rows).toEqual([
      { defaultImageSize: 'auto' },
    ]);
    expect((await query(`SELECT "creditRates" FROM "ModelPriceVersion"`)).rows).toEqual([
      { creditRates: rates },
    ]);
    const capped = await readFile(
      'prisma/migrations/202610260003_capped_generation_charge/migration.sql',
      'utf8',
    );
    if (pg) await pg.query(capped);
    else await embedded!.exec(capped);
    expect(
      (await query(`SELECT "billingMode",amount::text,settled::text FROM "CreditReservation"`))
        .rows,
    ).toEqual([{ billingMode: 'RESERVED', amount: '5', settled: '0' }]);
    const partial = randomUUID();
    await query(
      `INSERT INTO "AiRequest" (id,"userId","platformModelId","priceVersionId","idempotencyKey","payloadHash") SELECT $1,$2,$3,id,'capped-request',repeat('b',64) FROM "ModelPriceVersion"`,
      [partial, user, model],
    );
    await query(
      `INSERT INTO "CreditReservation" (id,"userId","requestId","billingMode",status,amount,settled,"resolvedAt") VALUES ($1,$2,$3,'POSTPAID','SETTLED',2,1,now())`,
      [randomUUID(), user, partial],
    );
    expect(
      (
        await query(
          `SELECT amount::text,settled::text FROM "CreditReservation" WHERE "requestId"=$1`,
          [partial],
        )
      ).rows,
    ).toEqual([{ amount: '2', settled: '1' }]);
    for (const settled of [-1, 3])
      await expect(
        query(`UPDATE "CreditReservation" SET settled=$1 WHERE "requestId"=$2`, [settled, partial]),
      ).rejects.toThrow();
  } finally {
    if (pg) {
      await pg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  }
});
