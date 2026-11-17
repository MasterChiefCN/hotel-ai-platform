import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';

const upgrade = '202611170005_visual_tableware_references';
describe('餐具上传升级保留管理员配置与历史版本', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = `tableware_${randomUUID().replaceAll('-', '')}`;
  const query = (sql: string, params: unknown[] = []) =>
    pg
      ? pg.query<Record<string, unknown>>(sql, params)
      : embedded!.query<Record<string, unknown>>(sql, params);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  let before: Record<string, unknown>[],
    oldVersions: Record<string, unknown>[],
    others: Record<string, unknown>[];
  const heads = () => query(`SELECT * FROM "VisualTemplate" WHERE "key"='food-plate'`);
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
    await execute(`UPDATE "VisualTemplate" t SET enabled=false,sort=99,revision=revision+1,
      draft=v.config || '{"name":"自定义餐具草稿","allowBatch":true,"creditsPerImage":"2.75"}'::jsonb
      FROM "VisualTemplateVersion" v WHERE t."key"='food-plate' AND v.id=t."currentVersionId";`);
    before = (await heads()).rows;
    oldVersions = (
      await query(
        `SELECT v.* FROM "VisualTemplateVersion" v JOIN "VisualTemplate" t ON t.id=v."templateId" WHERE t."key"='food-plate' ORDER BY v.version`,
      )
    ).rows;
    others = (await query(`SELECT * FROM "VisualTemplate" WHERE "key"<>'food-plate' ORDER BY id`))
      .rows;
    await execute(await readFile(`prisma/migrations/${upgrade}/migration.sql`, 'utf8'));
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('只追加餐具模式版本，草稿其他字段与启停排序保持原值', async () => {
    const after = (await heads()).rows[0]!;
    const original = before[0]!;
    expect(after).toMatchObject({
      enabled: false,
      sort: 99,
      revision: Number(original.revision) + 1,
      draft: { ...(original.draft as object), referenceMode: 'tableware' },
    });
    const latest = (
      await query(`SELECT * FROM "VisualTemplateVersion" WHERE id=$1::uuid`, [
        after.currentVersionId,
      ])
    ).rows[0]!;
    expect(latest.config).toEqual({
      ...(oldVersions.at(-1)!.config as object),
      referenceMode: 'tableware',
    });
    expect(
      (
        await query(
          `SELECT v.* FROM "VisualTemplateVersion" v JOIN "VisualTemplate" t ON t.id=v."templateId" WHERE t."key"='food-plate' AND v.id<>$1::uuid ORDER BY v.version`,
          [latest.id],
        )
      ).rows,
    ).toEqual(oldVersions);
    expect(
      (await query(`SELECT * FROM "VisualTemplate" WHERE "key"<>'food-plate' ORDER BY id`)).rows,
    ).toEqual(others);
    const sql = await readFile(`prisma/migrations/${upgrade}/migration.sql`, 'utf8');
    await execute(sql.slice(sql.indexOf('-- TABLEWARE_CARD_UPGRADE')));
    expect((await heads()).rows[0]).toEqual(after);
  });
});
