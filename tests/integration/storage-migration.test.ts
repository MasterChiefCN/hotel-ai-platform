import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';

it('COS 域名追加迁移回填已有桶的 Endpoint，并保留启用状态、测试记录和凭据', async () => {
  const schema = `storage_migration_${randomUUID().replaceAll('-', '')}`;
  const pg = process.env.TEST_DATABASE_URL
    ? new Client({ connectionString: process.env.TEST_DATABASE_URL })
    : undefined;
  const embedded = pg ? undefined : await PGlite.create();
  const query = async (sql: string) => (pg ? pg.query(sql) : embedded!.query(sql));
  try {
    if (pg) {
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    }
    const migration = '202610240005_cos_domains';
    for (const folder of (await migrationFolders()).filter((f) => f < migration)) {
      const sql = await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8');
      if (pg) await pg.query(sql);
      else await embedded!.exec(sql);
    }
    await query(`UPDATE "StorageSettings" SET bucket='legacy-1250000000', region='ap-shanghai',
      "encryptedCredentials"='existing-encrypted-credentials', enabled=true,
      "testedAt"='2026-10-23T12:00:00Z', revision=8`);
    const sql = await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8');
    if (pg) await pg.query(sql);
    else await embedded!.exec(sql);
    const result = await query(`SELECT endpoint, "cdnDomain", enabled, revision,
      "encryptedCredentials", "testedAt" IS NOT NULL AS tested FROM "StorageSettings"`);
    expect(result.rows).toEqual([
      {
        endpoint: 'https://legacy-1250000000.cos.ap-shanghai.myqcloud.com',
        cdnDomain: null,
        enabled: true,
        revision: 8,
        encryptedCredentials: 'existing-encrypted-credentials',
        tested: true,
      },
    ]);
    for (const folder of (await migrationFolders()).filter((f) => f > migration)) {
      const next = await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8');
      if (pg) await pg.query(next);
      else await embedded!.exec(next);
    }
    await query(
      `UPDATE "StorageSettings" SET endpoint='https://cos.example.com', "cdnDomain"='https://cdn.example.com'`,
    );
    const custom = await query(
      `SELECT endpoint, "cdnDomain", enabled, revision, "encryptedCredentials", "testedAt" IS NOT NULL AS tested FROM "StorageSettings"`,
    );
    expect(custom.rows).toEqual([
      {
        ...result.rows[0],
        endpoint: 'https://cos.example.com',
        cdnDomain: 'https://cdn.example.com',
      },
    ]);
    await expect(
      query(`UPDATE "StorageSettings" SET endpoint='https://cos.example.com/private'`),
    ).rejects.toThrow();
  } finally {
    if (pg) {
      await pg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  }
});
