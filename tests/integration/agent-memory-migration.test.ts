import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';
import { decryptSecret, encryptSecret } from '../../packages/security/src';

describe('助手资料隔离升级', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = `agent_memory_${randomUUID().replaceAll('-', '')}`;
  const sharedUser = randomUUID(),
    operationsUser = randomUUID(),
    emptyUser = randomUUID();
  const key = '1'.repeat(64);
  const facts = encryptSecret(
    JSON.stringify('原有共享酒店资料'),
    key,
    `operations:profile:${sharedUser}:v1`,
  );
  const preferences = encryptSecret(
    JSON.stringify(['原有创作偏好']),
    key,
    `agent:memory:${sharedUser}:v1`,
  );
  const query = (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    } else embedded = await PGlite.create();
    const migration = '202611020004_agent_memory_scope';
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await execute(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    for (const [i, id] of [sharedUser, operationsUser, emptyUser].entries())
      await query(
        `INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,$2,'fixture',now())`,
        [id, `memory_upgrade_${i}`],
      );
    await query(
      `INSERT INTO "OperationsProfile" ("userId","encryptedFacts",revision) VALUES ($1,$2,7),($3,'operations-only-ciphertext',4)`,
      [sharedUser, facts, operationsUser],
    );
    await query(
      `INSERT INTO "AgentMemory" ("userId","encryptedPreferences","onboardingDismissed",revision,"updatedAt") VALUES ($1,$2,true,9,now()),($3,$4,false,1,now())`,
      [
        sharedUser,
        preferences,
        emptyUser,
        encryptSecret('[]', key, `agent:memory:${emptyUser}:v1`),
      ],
    );
    await execute(await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8'));
    await execute(
      await readFile('prisma/migrations/202611030001_agent_logo/migration.sql', 'utf8'),
    );
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('原密文、事实/偏好版本和引导状态保留，迁入助手后不再预填运营', async () => {
    const row = (await query(`SELECT * FROM "AgentMemory" WHERE "userId"=$1`, [sharedUser]))
      .rows[0]!;
    expect(row).toMatchObject({
      encryptedFacts: facts,
      profileRevision: 7,
      encryptedPreferences: preferences,
      revision: 9,
      onboardingDismissed: true,
      logoMaterialId: null,
    });
    expect(
      JSON.parse(
        decryptSecret(String(row.encryptedFacts), key, `operations:profile:${sharedUser}:v1`),
      ),
    ).toBe('原有共享酒店资料');
    expect(
      (await query(`SELECT * FROM "OperationsProfile" WHERE "userId"=$1`, [sharedUser])).rows,
    ).toHaveLength(0);
    expect(
      (await query(`SELECT * FROM "OperationsProfile" WHERE "userId"=$1`, [operationsUser]))
        .rows[0],
    ).toMatchObject({ encryptedFacts: 'operations-only-ciphertext', revision: 4 });
    expect(
      (
        await query(
          `SELECT "encryptedFacts","profileRevision" FROM "AgentMemory" WHERE "userId"=$1`,
          [emptyUser],
        )
      ).rows[0],
    ).toEqual({ encryptedFacts: null, profileRevision: 0 });
    expect(
      (await query(`SELECT * FROM "AgentMemory" WHERE "userId"=$1`, [operationsUser])).rows,
    ).toHaveLength(0);
  });
  it('数据库拒绝非法版本或空密文，旧密文不能用于另一用户', async () => {
    for (const assignment of [
      '"profileRevision"=-1',
      '"encryptedFacts"=\'\'',
      '"encryptedFacts"=NULL',
    ])
      await expect(
        query(`UPDATE "AgentMemory" SET ${assignment} WHERE "userId"=$1`, [sharedUser]),
      ).rejects.toThrow('agent_memory_profile_valid');
    expect(() => decryptSecret(facts, key, `operations:profile:${operationsUser}:v1`)).toThrow();
  });
});
