import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';
import { builtinRules } from '../../packages/ota/src/builtin-rules';
import { readOtaRuleConfig } from '../../packages/contracts/src/ota';

it('六套内置规则随升级可用；保留管理员规则及草稿，撤下后重跑不复活，版本保持不可变', async () => {
  const db = await PGlite.create();
  const migration = '202611090002_ota_builtin_rules';
  try {
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await db.exec(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    const original = (
      await db.query<{ id: string; draft: unknown }>(
        'SELECT id,draft FROM "OtaRule" WHERE platform=\'ctrip\'',
      )
    ).rows[0]!;
    await db.exec(`INSERT INTO "OtaRuleVersion" (id,"ruleId",version,config) VALUES
      ('00000000-0000-4000-8000-000000000001','${original.id}',1,'{"title":"管理员专用规则","content":"保留我的规则"}');
      UPDATE "OtaRule" SET enabled=true,"currentVersionId"='00000000-0000-4000-8000-000000000001' WHERE id='${original.id}';`);
    const sql = await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8');
    await db.exec(sql);
    const rows = (
      await db.query<{ id: string; key: string; enabled: boolean; config: unknown }>(
        'SELECT r.id,r.key,r.enabled,v.config FROM "OtaRule" r JOIN "OtaRuleVersion" v ON v.id=r."currentVersionId" WHERE r.key LIKE \'builtin-%\' ORDER BY r.key',
      )
    ).rows;
    expect(rows).toHaveLength(6);
    expect(rows.filter((r) => r.enabled)).toHaveLength(5);
    for (const r of rows) {
      expect(readOtaRuleConfig(r.config)).toEqual({
        ...builtinRules.find((b) => b.key === r.key)!.config,
        title: builtinRules.find((b) => b.key === r.key)!.config.title + ' · 内置v1',
      });
      if (r.key === 'builtin-ctrip-appeal-v1') expect(r.enabled).toBe(false);
    }
    expect(
      (
        await db.query('SELECT draft,enabled,"currentVersionId" FROM "OtaRule" WHERE id=$1', [
          original.id,
        ])
      ).rows,
    ).toEqual([
      {
        draft: original.draft,
        enabled: true,
        currentVersionId: '00000000-0000-4000-8000-000000000001',
      },
    ]);
    await db.exec('UPDATE "OtaRule" SET enabled=false WHERE key LIKE \'builtin-%\'');
    await db.exec(sql);
    expect(
      (await db.query('SELECT id FROM "OtaRule" WHERE key LIKE \'builtin-%\' AND enabled')).rows,
    ).toHaveLength(0);
    expect((await db.query('SELECT id FROM "OtaRule"')).rows).toHaveLength(10);
    await expect(
      db.exec(`UPDATE "OtaRuleVersion" SET config='{}' WHERE "ruleId"='${rows[0]!.id}'`),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 60000);
