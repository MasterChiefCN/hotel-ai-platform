import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';

it('升级移除四条旧规则、清理解读草稿，保留已发布原始快照并阻止恢复已删除规则', async () => {
  const db = await PGlite.create();
  const migration = '202611090003_ota_rule_simplification';
  const legacyVersionId = '00000000-0000-4000-8000-000000000001';
  const customId = '00000000-0000-4000-8000-000000000002';
  try {
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await db.exec(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    const legacy = (
      await db.query<{ id: string }>('SELECT id FROM "OtaRule" WHERE key=\'ctrip-appeal\'')
    ).rows[0]!;
    const snapshot = { title: '旧发布资料', content: '原文条件完整保留', guidance: '历史解读' };
    await db.exec('UPDATE "OtaRule" SET enabled=false WHERE key=\'builtin-ctrip-appeal-v1\'');
    await db.query(
      'INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config) VALUES ($1,$2,1,$3)',
      [legacyVersionId, legacy.id, JSON.stringify(snapshot)],
    );
    await db.query('UPDATE "OtaRule" SET enabled=true,"currentVersionId"=$1 WHERE id=$2', [
      legacyVersionId,
      legacy.id,
    ]);
    await db.query(
      "INSERT INTO \"OtaRule\" (id,key,platform,kind,draft) VALUES ($1,'custom-preserved','feizhu','APPEAL',$2)",
      [customId, JSON.stringify(snapshot)],
    );
    await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8'));

    expect(
      (await db.query('SELECT id FROM "OtaRule" WHERE "deletedAt" IS NOT NULL AND NOT enabled'))
        .rows,
    ).toHaveLength(4);
    expect(
      (
        await db.query(
          'SELECT id FROM "OtaRule" WHERE "deletedAt" IS NULL AND key LIKE \'builtin-%\'',
        )
      ).rows,
    ).toHaveLength(6);
    expect((await db.query('SELECT draft FROM "OtaRule" WHERE id=$1', [customId])).rows[0]).toEqual(
      { draft: { title: snapshot.title, content: snapshot.content } },
    );
    expect(
      (await db.query('SELECT config FROM "OtaRuleVersion" WHERE id=$1', [legacyVersionId]))
        .rows[0],
    ).toEqual({ config: snapshot });

    await expect(
      db.query('UPDATE "OtaRule" SET "deletedAt"=NULL WHERE id=$1', [legacy.id]),
    ).rejects.toThrow();
    await expect(
      db.query('UPDATE "OtaRule" SET enabled=true WHERE id=$1', [legacy.id]),
    ).rejects.toThrow();
    await expect(
      db.query('UPDATE "OtaRule" SET draft=\'{}\' WHERE id=$1', [legacy.id]),
    ).rejects.toThrow();
    await expect(
      db.query('INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config) VALUES ($1,$2,2,$3)', [
        customId,
        legacy.id,
        JSON.stringify(snapshot),
      ]),
    ).rejects.toThrow();
    await expect(db.query('DELETE FROM "OtaRule" WHERE id=$1', [legacy.id])).rejects.toThrow();
    await expect(
      db.query('UPDATE "OtaRuleVersion" SET config=\'{}\' WHERE id=$1', [legacyVersionId]),
    ).rejects.toThrow();
    // 旧内置资料迁移再次执行，也不会恢复管理员后来删除的条目。
    await db.exec(
      'UPDATE "OtaRule" SET "deletedAt"=CURRENT_TIMESTAMP,enabled=false WHERE key=\'builtin-douyin-appeal-v1\'',
    );
    await db.exec(
      await readFile('prisma/migrations/202611090002_ota_builtin_rules/migration.sql', 'utf8'),
    );
    expect(
      (
        await db.query(
          'SELECT id FROM "OtaRule" WHERE key=\'builtin-douyin-appeal-v1\' AND "deletedAt" IS NULL',
        )
      ).rows,
    ).toHaveLength(0);
  } finally {
    await db.close();
  }
}, 60000);
