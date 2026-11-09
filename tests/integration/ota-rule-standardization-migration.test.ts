import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';

it('规则统一仅追加默认标题快照，保留自定义标题、草稿、截图、停用及删除状态，重复执行无新增', async () => {
  const db = await PGlite.create();
  const migration = '202611090004_ota_rule_standardization';
  try {
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await db.exec(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    await db.exec(`
      INSERT INTO "OtaRuleAsset" (id,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes",state)
      VALUES ('00000000-0000-4000-8000-000000000001','local','local','local','test/old.png','image/png',100,'READY');
      INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config)
      SELECT '00000000-0000-4000-8000-000000000002',r.id,2,jsonb_set(v.config,'{assetIds}','["00000000-0000-4000-8000-000000000001"]')
      FROM "OtaRule" r JOIN "OtaRuleVersion" v ON v.id=r."currentVersionId" WHERE r.key='builtin-ctrip-appeal-v1';
      INSERT INTO "OtaRuleVersionAsset" VALUES ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
      UPDATE "OtaRule" SET "currentVersionId"='00000000-0000-4000-8000-000000000002',draft='{"title":"管理员自己的草稿","content":"保留内容"}' WHERE key='builtin-ctrip-appeal-v1';
      INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config)
      SELECT '00000000-0000-4000-8000-000000000003',r.id,2,jsonb_set(v.config,'{title}','"我的飞猪规则"')
      FROM "OtaRule" r JOIN "OtaRuleVersion" v ON v.id=r."currentVersionId" WHERE r.key='builtin-feizhu-appeal-v1';
      UPDATE "OtaRule" SET "currentVersionId"='00000000-0000-4000-8000-000000000003' WHERE key='builtin-feizhu-appeal-v1';
      UPDATE "OtaRule" SET enabled=false,"deletedAt"=now() WHERE key='builtin-douyin-appeal-v1';
      UPDATE "OtaRule" SET enabled=false WHERE key='builtin-meituan-appeal-v1';
    `);
    const before = (
      await db.query<{ id: string; config: unknown }>(
        'SELECT id,config FROM "OtaRuleVersion" ORDER BY id',
      )
    ).rows;
    const deleted = (
      await db.query('SELECT * FROM "OtaRule" WHERE key=\'builtin-douyin-appeal-v1\'')
    ).rows;
    const sql = await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8');
    await db.exec(sql);
    const rules = (
      await db.query<{ key: string; enabled: boolean; title: string; draft: unknown }>(
        'SELECT r.key,r.enabled,v.config->>\'title\' AS title,r.draft FROM "OtaRule" r JOIN "OtaRuleVersion" v ON v.id=r."currentVersionId"',
      )
    ).rows;
    expect(rules.find((r) => r.key === 'builtin-ctrip-appeal-v1')).toMatchObject({
      title: '携程差评申诉参考',
      enabled: true,
      draft: { title: '管理员自己的草稿', content: '保留内容' },
    });
    expect(rules.find((r) => r.key === 'builtin-feizhu-appeal-v1')!.title).toBe('我的飞猪规则');
    expect(rules.find((r) => r.key === 'builtin-meituan-appeal-v1')).toMatchObject({
      title: '美团差评申诉参考',
      enabled: false,
    });
    expect(
      (await db.query('SELECT * FROM "OtaRule" WHERE key=\'builtin-douyin-appeal-v1\'')).rows,
    ).toEqual(deleted);
    for (const old of before)
      expect(
        (await db.query('SELECT id,config FROM "OtaRuleVersion" WHERE id=$1', [old.id])).rows[0],
      ).toEqual(old);
    expect(
      (
        await db.query(
          'SELECT a."assetId" FROM "OtaRule" r JOIN "OtaRuleVersionAsset" a ON a."versionId"=r."currentVersionId" WHERE r.key=\'builtin-ctrip-appeal-v1\'',
        )
      ).rows,
    ).toEqual([{ assetId: '00000000-0000-4000-8000-000000000001' }]);
    const count = (await db.query('SELECT count(*) FROM "OtaRuleVersion"')).rows;
    await db.exec(sql);
    expect((await db.query('SELECT count(*) FROM "OtaRuleVersion"')).rows).toEqual(count);
  } finally {
    await db.close();
  }
}, 60000);
