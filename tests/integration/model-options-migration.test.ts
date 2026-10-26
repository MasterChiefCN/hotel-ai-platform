import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { migrationFolders } from '../support/migrations';
import { defaultImageSizes } from '../../packages/contracts/src/images';

it('模型追加迁移扩展旧上限、保留较小限制及价格快照，并移除图片 Token 配置列', async () => {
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
  } finally {
    if (pg) {
      await pg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  }
});
