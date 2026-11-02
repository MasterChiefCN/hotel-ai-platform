import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';

describe('运营升级保留已发布配置、草稿与节点日期', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = `operations_upgrade_${randomUUID().replaceAll('-', '')}`;
  const customVersion = randomUUID(),
    defaultModel = randomUUID();
  const query = (sql: string, params: unknown[] = []) =>
    pg ? pg.query(sql, params) : embedded!.query(sql, params);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    } else embedded = await PGlite.create();
    // 模拟已部署最新 main（含助手/搜索）后，再补上这两份较早时间戳的迁移。
    const upgrades = [
      '202610310001_operations_content_config',
      '202611010001_operation_node_rules',
    ];
    const existing = (await migrationFolders()).filter((folder) => !upgrades.includes(folder));
    for (const folder of [...existing, ...upgrades]) {
      if (folder === '202610310001_operations_content_config') {
        // 模拟旧版后台的正常操作，不依赖空数据库的版本号和默认日期。
        await query(
          `INSERT INTO "OperationTemplateVersion" (id,"templateId",version,config)
          SELECT $1,t.id,2,jsonb_set(jsonb_set(v.config,'{name}',to_jsonb('管理员营销方案'::text)),
            '{defaultModelId}',to_jsonb($2::text))
          FROM "OperationTemplate" t JOIN "OperationTemplateVersion" v ON v.id=t."currentVersionId"
          WHERE t.scene='marketing'`,
          [customVersion, defaultModel],
        );
        await query(
          `UPDATE "OperationTemplate" SET "currentVersionId"=$1,
          enabled=false,sort=77,revision=revision+1 WHERE scene='marketing'`,
          [customVersion],
        );
        await query(`UPDATE "OperationTemplate" t SET draft=jsonb_set(v.config,'{name}',
          to_jsonb('尚未发布的自由文案草稿'::text)),revision=t.revision+1
          FROM "OperationTemplateVersion" v WHERE v.id=t."currentVersionId" AND t.scene='free'`);
        await query(`UPDATE "OperationNode" SET month=12,day=1,enabled=false,revision=revision+1
          WHERE id='50000000-0000-4000-8000-000000000002'`);
      }
      await execute(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    }
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('已有第 2 版仍可升级，保留发布指针、默认模型与管理设置', async () => {
    const { rows } = await query(`SELECT t."currentVersionId",t.enabled,t.sort,t.revision,
      v.config->>'name' AS name,v.config->>'defaultModelId' AS model,
      (SELECT count(*)::int FROM "OperationTemplateVersion" WHERE "templateId"=t.id) AS versions
      FROM "OperationTemplate" t JOIN "OperationTemplateVersion" v ON v.id=t."currentVersionId"
      WHERE t.scene='marketing'`);
    expect(rows[0]).toMatchObject({
      currentVersionId: customVersion,
      enabled: false,
      sort: 77,
      revision: 2,
      name: '管理员营销方案',
      model: defaultModel,
      versions: 2,
    });
  });
  it('未修改模板采用新默认内容，旧版本与已保存草稿保留', async () => {
    const { rows } = await query(`SELECT t.scene,t.draft->>'name' AS draft,v.version,
      v.config->>'defaultStyle' AS style FROM "OperationTemplate" t
      JOIN "OperationTemplateVersion" v ON v.id=t."currentVersionId" ORDER BY t.scene`);
    expect(rows.find((r) => r.scene === 'free')).toMatchObject({
      version: 2,
      draft: '尚未发布的自由文案草稿',
      style: '自然亲切',
    });
    expect(rows.find((r) => r.scene === 'video')).toMatchObject({ version: 2, style: '口语自然' });
    expect(
      (await query(`SELECT count(*)::int AS count FROM "OperationTemplateVersion" WHERE version=1`))
        .rows[0],
    ).toEqual({ count: 6 });
  });
  it('已有冬季节点日期不会与新规则冲突或被覆盖', async () => {
    expect(
      (
        await query(`SELECT month,day,rule,enabled FROM "OperationNode"
      WHERE id='50000000-0000-4000-8000-000000000002'`)
      ).rows[0],
    ).toEqual({
      month: 12,
      day: 1,
      rule: null,
      enabled: false,
    });
  });
  it('新规则的 SQL 约束拒绝缺字段、错误类型、无效日期和未知字段', async () => {
    for (const rule of [
      {},
      { type: 'lunar' },
      { type: 'lunar', month: '5', day: 5 },
      { type: 'lunar', month: 5, day: 31 },
      { type: 'lunar', month: 5, day: 5, extra: true },
      { type: 'weekday', month: 5, week: 2.5, weekday: 0 },
      { type: 'range', from: { month: 2, day: 30 }, to: { month: 3, day: 2 } },
      { type: 'term', month: 4, startDay: 6, endDay: 4, term: '清明' },
    ])
      await expect(
        query(
          `UPDATE "OperationNode" SET rule=$1::jsonb,month=NULL,day=NULL
      WHERE id='50000000-0000-4000-8000-000000000002'`,
          [JSON.stringify(rule)],
        ),
      ).rejects.toThrow();
  });
  it('日期规则仍与公历列互斥，无日期节点可以保存和停用', async () => {
    await expect(
      query(`UPDATE "OperationNode" SET rule='{"type":"lunar","month":5,"day":5}'
      WHERE id='50000000-0000-4000-8000-000000000002'`),
    ).rejects.toThrow();
    await query(`UPDATE "OperationNode" SET month=NULL,day=NULL,rule=NULL,enabled=false
      WHERE id='50000000-0000-4000-8000-000000000002'`);
    expect((await query(`SELECT count(*)::int AS count FROM "OperationNode"`)).rows[0]).toEqual({
      count: 25,
    });
  });
});
