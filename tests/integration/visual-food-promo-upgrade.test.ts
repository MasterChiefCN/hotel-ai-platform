import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';
import { visualConfigSchema } from '../../packages/visual-factory/src/templates';
import {
  retiredVisualTemplateKeys,
  visualReferenceMinimum,
} from '../../packages/contracts/src/visual-factory';

const upgrade = '202611110001_visual_food_promo_cards';
describe('餐饮与营销分类升级保留旧版本和管理员配置', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = `food_promo_${randomUUID().replaceAll('-', '')}`;
  const query = (sql: string, params: unknown[] = []) =>
    pg ? pg.query(sql, params) : embedded!.query(sql, params);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  const rows = async (sql: string, params: unknown[] = []) => (await query(sql, params)).rows;
  const customKeys = ['food-dish', 'food-space', 'promo-brand'];
  const customHeads = () =>
    rows(`SELECT * FROM "VisualTemplate" WHERE "key"=ANY($1::varchar[]) ORDER BY "key"`, [
      customKeys,
    ]);
  let versionsBefore: unknown[], headsBefore: unknown[], roomBefore: unknown[];
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    } else {
      embedded = await PGlite.create();
      await embedded.exec(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    }
    for (const folder of (await migrationFolders()).filter((f) => f < upgrade))
      await execute(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    await execute(`
      UPDATE "VisualTemplate" t SET draft=v.config,revision=revision+1
        FROM "VisualTemplateVersion" v WHERE t."key"='food-dish' AND v.id=t."currentVersionId";
      UPDATE "VisualTemplate" SET sort=97,revision=revision+1 WHERE "key"='food-space';
      INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
        SELECT '20000000-0000-4000-8000-000000000999'::uuid,t.id,3,
          jsonb_set(v.config,'{name}',to_jsonb('管理员品牌卡'::text))
        FROM "VisualTemplate" t JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId" WHERE t."key"='promo-brand';
      UPDATE "VisualTemplate" SET "currentVersionId"='20000000-0000-4000-8000-000000000999'::uuid,revision=revision+1 WHERE "key"='promo-brand';
    `);
    versionsBefore = await rows('SELECT * FROM "VisualTemplateVersion" ORDER BY id');
    headsBefore = await customHeads();
    roomBefore = await rows(
      `SELECT * FROM "VisualTemplate" WHERE scene IN ('room','free') ORDER BY id`,
    );
    await execute(await readFile(`prisma/migrations/${upgrade}/migration.sql`, 'utf8'));
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('用户目录为餐饮两类十张、营销三类十二张，不出现节日祝福或旧通用卡', async () => {
    const list = await rows(
      `SELECT t."key",t.scene,v.config FROM "VisualTemplate" t
      JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
      WHERE t.enabled AND NOT (t."key"=ANY($1::varchar[])) ORDER BY t.sort`,
      [retiredVisualTemplateKeys],
    );
    expect(list).toHaveLength(31);
    const groups = new Map<string, number>();
    for (const row of list.filter((r) => r.scene === 'food' || r.scene === 'promo')) {
      const config = visualConfigSchema.parse(row.config);
      groups.set(config.category!, (groups.get(config.category!) ?? 0) + 1);
      expect(config.name).not.toContain('节日祝福');
      expect(config.description.length).toBeGreaterThan(10);
      expect(config.prompt.length).toBeGreaterThan(30);
      expect(visualReferenceMinimum(row.scene as 'food' | 'promo', config)).toBe(
        ['food-meal-compose', 'brand-collage'].includes(row.key as string)
          ? 2
          : row.scene === 'food'
            ? 1
            : 0,
      );
    }
    expect(Object.fromEntries(groups)).toEqual({
      餐品: 5,
      环境: 5,
      活动海报: 5,
      节日营销: 3,
      品牌宣传: 4,
    });
  });
  it('旧快照逐字保留，管理员草稿、排序、发布指针及其他板块不变', async () => {
    expect(
      await rows(`SELECT * FROM "VisualTemplateVersion" WHERE "templateId" NOT BETWEEN
      '10000000-0000-4000-8000-000000000301'::uuid AND '10000000-0000-4000-8000-000000000322'::uuid ORDER BY id`),
    ).toEqual(versionsBefore);
    expect(await customHeads()).toEqual(headsBefore);
    expect(
      await rows(`SELECT * FROM "VisualTemplate" WHERE scene IN ('room','free') ORDER BY id`),
    ).toEqual(roomBefore);
    expect(
      await rows(
        `SELECT "key",enabled FROM "VisualTemplate" WHERE "key"=ANY($1::varchar[]) ORDER BY "key"`,
        [['food-meal', 'promo-activity', 'promo-festival']],
      ),
    ).toEqual([
      { key: 'food-meal', enabled: false },
      { key: 'promo-activity', enabled: false },
      { key: 'promo-festival', enabled: false },
    ]);
  });
  it('数据库拒绝无效参考图模式，旧配置不要求补字段', async () => {
    const [row] = await rows(`SELECT t.id,v.config FROM "VisualTemplate" t
      JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId" WHERE t."key"='food-meal-compose'`);
    await expect(
      query(
        `INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ($1,$2,2,$3::jsonb)`,
        [
          randomUUID(),
          row!.id,
          JSON.stringify({ ...(row!.config as object), referenceMode: 'invalid' }),
        ],
      ),
    ).rejects.toThrow();
    await expect(
      query(`UPDATE "VisualTemplate" SET draft=$1::jsonb WHERE id=$2`, [
        JSON.stringify({ ...(row!.config as object), referenceMode: null }),
        row!.id,
      ]),
    ).rejects.toThrow();
  });
});
