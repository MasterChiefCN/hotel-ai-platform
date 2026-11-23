import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';

// CI 使用真实 PostgreSQL；本地无 Docker 时执行同一 SQL 迁移到 PGlite。
describe('PostgreSQL 数据完整性', () => {
  let pg: Client | undefined;
  let embedded: PGlite | undefined;
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const query = async (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  const userA = randomUUID();
  const userB = randomUUID();
  const grantId = randomUUID();
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      // 每次运行独立 schema，绝不重建 public。
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    } else embedded = new PGlite();
    for (const file of await migrationFolders()) {
      const sql = await readFile(`prisma/migrations/${file}/migration.sql`, 'utf8');
      if (pg) await pg.query(sql);
      else await embedded!.exec(sql);
    }
    await query(
      'INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,$2,\'hash\',now()),($3,$4,\'hash\',now())',
      [userA, 'user_a', userB, 'user_b'],
    );
    await query('INSERT INTO "CreditAccount" ("userId") VALUES ($1), ($2)', [userA, userB]);
    await query(
      'INSERT INTO "CreditGrant" (id,"userId",source,"sourceKey",amount,remaining,"validFrom","expiresAt") VALUES ($1,$2,\'MANUAL\',\'initial\',100,100,now(),now()+interval \'1 month\')',
      [grantId, userA],
    );
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('成功创建全部基础表', async () => {
    const result = await query(
      'SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = current_schema()',
    );
    expect(result.rows[0]?.count).toBe(100);
  });
  it('新环境没有组织或酒店表，数据库只允许两种用户角色', async () => {
    const retired = await query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()
       AND table_name IN ('Workspace', 'Membership', 'Hotel', 'HotelMembership', 'WorkspaceInvitation')`,
    );
    expect(retired.rows).toHaveLength(0);
    await expect(
      query('UPDATE "User" SET "platformRole" = \'OWNER\' WHERE id=$1', [userA]),
    ).rejects.toThrow();
  });
  it('助手Logo复合外键阻止跨用户或不存在的素材引用，允许解除关联而保留原文件', async () => {
    const id = randomUUID();
    await query(`INSERT INTO "Material" (id,"userId",source,name) VALUES ($1,$2,'UPLOAD','Logo')`, [
      id,
      userA,
    ]);
    await query(
      `INSERT INTO "AgentMemory" ("userId","encryptedPreferences","updatedAt","logoMaterialId") VALUES ($1,'ciphertext',now(),$2)`,
      [userA, id],
    );
    await expect(
      query(
        `INSERT INTO "AgentMemory" ("userId","encryptedPreferences","updatedAt","logoMaterialId") VALUES ($1,'ciphertext',now(),$2)`,
        [userB, id],
      ),
    ).rejects.toThrow('AgentMemory_logoMaterialId_userId_fkey');
    await expect(
      query(`UPDATE "AgentMemory" SET "logoMaterialId"=$1 WHERE "userId"=$2`, [
        randomUUID(),
        userA,
      ]),
    ).rejects.toThrow('AgentMemory_logoMaterialId_userId_fkey');
    await query(`UPDATE "AgentMemory" SET "logoMaterialId"=NULL WHERE "userId"=$1`, [userA]);
    expect((await query(`SELECT id FROM "Material" WHERE id=$1`, [id])).rows).toHaveLength(1);
  });
  it('发放来源幂等，拒绝重复发放', async () => {
    await expect(
      query(
        'INSERT INTO "CreditGrant" (id,"userId",source,"sourceKey",amount,remaining,"validFrom","expiresAt") VALUES ($1,$2,\'MANUAL\',\'initial\',100,100,now(),now()+interval \'1 month\')',
        [randomUUID(), userA],
      ),
    ).rejects.toThrow();
  });
  it('拒绝负数余额和超额冻结', async () => {
    await expect(
      query('UPDATE "CreditGrant" SET remaining=-1 WHERE id=$1', [grantId]),
    ).rejects.toThrow();
    await expect(
      query('UPDATE "CreditGrant" SET held=101 WHERE id=$1', [grantId]),
    ).rejects.toThrow();
  });
  it('数据库拒绝跨用户账本关联', async () => {
    await expect(
      query(
        'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'GRANT\',100,0,\'cross-tenant\',\'test\')',
        [randomUUID(), userB, grantId],
      ),
    ).rejects.toThrow();
  });
  it('账本只能追加，拒绝改写与删除', async () => {
    const id = randomUUID();
    await query(
      'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'GRANT\',100,0,\'grant-initial\',\'test\')',
      [id, userA, grantId],
    );
    await expect(
      query('UPDATE "CreditLedger" SET reason=\'rewritten\' WHERE id=$1', [id]),
    ).rejects.toThrow('immutable');
    await expect(query('DELETE FROM "CreditLedger" WHERE id=$1', [id])).rejects.toThrow(
      'immutable',
    );
  });
  it('拒绝不符合流水类型的资金变化', async () => {
    await expect(
      query(
        'INSERT INTO "CreditLedger" (id,"userId","grantId",kind,"deltaRemaining","deltaHeld","operationKey",reason) VALUES ($1,$2,$3,\'HOLD\',-1,1,\'bad-hold\',\'test\')',
        [randomUUID(), userA, grantId],
      ),
    ).rejects.toThrow();
  });
  it('归一化邮箱保证大小写唯一语义', async () => {
    await expect(
      query(
        'INSERT INTO "User" (id,username,email,"passwordHash","updatedAt") VALUES ($1,\'upper_user\',\'UPPER@example.com\',\'hash\',now())',
        [randomUUID()],
      ),
    ).rejects.toThrow();
  });
  it('找回密码用途必须绑定账号与密码摘要，拒绝未知用途及负数投递次数', async () => {
    const sql = `INSERT INTO "EmailVerification" (id,email,purpose,"userId","credentialHash","policyVersion","codeHash","expiresAt")
      VALUES ($1,'recover@example.test',$2,$3,$4,1,'hash',now()+interval '10 minutes')`;
    const id = 'a'.repeat(64);
    await expect(query(sql, [id, 'RESET_PASSWORD', null, null])).rejects.toThrow();
    await expect(query(sql, [id, 'UNRECOGNIZED', userA, 'b'.repeat(64)])).rejects.toThrow();
    await query(sql, [id, 'RESET_PASSWORD', userA, 'b'.repeat(64)]);
    await expect(
      query(
        `INSERT INTO "OutboxEvent" (id,topic,"dedupeKey",payload,attempts) VALUES ($1,'test','negative','{}',-1)`,
        [randomUUID()],
      ),
    ).rejects.toThrow();
  });
});
