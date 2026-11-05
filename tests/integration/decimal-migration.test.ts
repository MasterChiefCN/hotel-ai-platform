import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { migrationFolders } from '../support/migrations';

it('百分之一积分迁移拒绝静默重解释已有整数账务，保留原额度不改写', async () => {
  const schema = 'decimal_migration_' + randomUUID().replaceAll('-', '');
  const pg = process.env.TEST_DATABASE_URL
    ? new Client({ connectionString: process.env.TEST_DATABASE_URL })
    : undefined;
  const embedded = pg ? undefined : await PGlite.create();
  const query = async (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  const exec = async (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  try {
    if (pg) {
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    }
    const migration = '202611050002_decimal_credits';
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await exec(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    const planId = randomUUID();
    await query(`INSERT INTO "Plan" (id,code,name) VALUES ($1,'old-integers','旧积分')`, [planId]);
    await query(
      `INSERT INTO "PlanVersion" (id,"planId",version,"periodCredits","priceMinor",entitlements) VALUES ($1,$2,1,100,100,'{}')`,
      [randomUUID(), planId],
    );
    await expect(
      exec(await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8')),
    ).rejects.toThrow('fresh development database');
    expect(
      (await query(`SELECT "periodCredits"::text AS credits FROM "PlanVersion"`)).rows,
    ).toEqual([{ credits: '100' }]);
  } finally {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  }
});
