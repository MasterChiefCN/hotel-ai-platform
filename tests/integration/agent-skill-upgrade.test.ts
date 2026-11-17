import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';
import { configSchema, defaultConfig } from '../../packages/agent/src/config';

const upgrade = '202611170006_markdown_skills';
describe('Markdown技能追加升级保留历史并清除经验数据', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = 'skills_' + randomUUID().replaceAll('-', '');
  const query = (sql: string, params: unknown[] = []) =>
    pg
      ? pg.query<Record<string, unknown>>(sql, params)
      : embedded!.query<Record<string, unknown>>(sql, params);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  const ids = {
    user: randomUUID(),
    session: randomUUID(),
    config: randomUUID(),
    task: randomUUID(),
    message: randomUUID(),
    run: randomUUID(),
    skill: randomUUID(),
    version: randomUUID(),
    experience: randomUUID(),
  };
  const legacyConfig = {
    ...defaultConfig,
    tools: ['read_profile', 'search_experiences', 'save_experience'],
  };
  const definition = {
    code: 'old-custom',
    name: '管理员旧方法',
    description: '历史管理员内容',
    instructions: '历史工作方法',
    tools: ['read_profile', 'search_experiences'],
  };
  let before: Record<string, unknown>[];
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
    await query(
      'INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,\'upgrade_user\',\'test-hash\',now())',
      [ids.user],
    );
    await query(
      'INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES ($1,$2,$3,now()+interval \'1 day\')',
      [ids.session, ids.user, randomUUID()],
    );
    await query('INSERT INTO "AgentConfigVersion" (id,version,config) VALUES ($1,1,$2::jsonb)', [
      ids.config,
      JSON.stringify(legacyConfig),
    ]);
    await query(
      'INSERT INTO "AgentSkill" (id,code,draft,"updatedAt") VALUES ($1,\'old-custom\',$2::jsonb,now())',
      [ids.skill, JSON.stringify(definition)],
    );
    await query(
      'INSERT INTO "AgentSkillVersion" (id,"skillId",version,config) VALUES ($1,$2,1,$3::jsonb)',
      [ids.version, ids.skill, JSON.stringify(definition)],
    );
    await query(
      'UPDATE "AgentSkill" SET enabled=true,"currentVersionId"=$1,revision=revision+1 WHERE id=$2',
      [ids.version, ids.skill],
    );
    await query(
      'INSERT INTO "AgentTask" (id,"userId",title,"updatedAt") VALUES ($1,$2,\'旧任务\',now())',
      [ids.task, ids.user],
    );
    const catalog = [
      {
        id: ids.skill,
        versionId: ids.version,
        version: 1,
        name: definition.name,
        description: definition.description,
        applicability: '',
        exclusions: '',
      },
    ];
    await query(
      'INSERT INTO "AgentRun" (id,"taskId","userId","sessionId","configVersionId","idempotencyKey","payloadHash",status,"encryptedInput","skillCatalog","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,\'SUCCEEDED\',\'opaque-input\',$8::jsonb,now())',
      [
        ids.run,
        ids.task,
        ids.user,
        ids.session,
        ids.config,
        randomUUID(),
        'a'.repeat(64),
        JSON.stringify(catalog),
      ],
    );
    await query(
      'INSERT INTO "AgentRunSkill" (id,"runId","userId","skillId","skillVersionId") VALUES ($1,$2,$3,$4,$5)',
      [randomUUID(), ids.run, ids.user, ids.skill, ids.version],
    );
    await query(
      'INSERT INTO "AgentMessage" (id,"taskId","userId",key,role,"encryptedContent") VALUES ($1,$2,$3,$4,\'assistant\',\'opaque-message\')',
      [ids.message, ids.task, ids.user, ids.run + ':assistant'],
    );
    await query(
      'INSERT INTO "AgentExperience" (id,"userId","sourceTaskId","sourceMessageId","memoryRevision","profileRevision","encryptedContent","tokenHashes","updatedAt") VALUES ($1,$2,$3,$4,0,0,\'opaque-experience\',ARRAY[\'hash\'],now())',
      [ids.experience, ids.user, ids.task, ids.message],
    );
    before = (await query('SELECT * FROM "AgentSkillVersion"')).rows;
    await execute(await readFile(`prisma/migrations/${upgrade}/migration.sql`, 'utf8'));
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('已有经验表被删除、用户选择为空，旧技能和配置版本未被重写', async () => {
    expect(
      (await query('SELECT to_regclass(\'"AgentExperience"\') AS name')).rows[0]!.name,
    ).toBeNull();
    expect((await query('SELECT * FROM "UserAgentSkill"')).rows).toEqual([]);
    expect((await query('SELECT * FROM "AgentSkillVersion"')).rows).toEqual(before);
    const config = (
      await query('SELECT config FROM "AgentConfigVersion" WHERE id=$1', [ids.config])
    ).rows[0]!.config;
    expect(config).toEqual(legacyConfig);
    expect(configSchema.parse(config).tools).toEqual(['read_profile']);
    expect((await query('SELECT * FROM "AgentRunSkill"')).rows).toHaveLength(1);
  });
  it('旧批次标记为协议1，新批次默认协议2，快照及加载关系仍不可改写', async () => {
    expect(
      (await query('SELECT "skillSelectionVersion" FROM "AgentRun" WHERE id=$1', [ids.run]))
        .rows[0]!.skillSelectionVersion,
    ).toBe(1);
    await expect(
      query('UPDATE "AgentRun" SET "skillSelectionVersion"=2 WHERE id=$1', [ids.run]),
    ).rejects.toThrow();
    await expect(
      query('DELETE FROM "AgentRunSkill" WHERE "runId"=$1', [ids.run]),
    ).rejects.toThrow();
    const id = randomUUID();
    await query(
      'INSERT INTO "AgentRun" (id,"taskId","userId","sessionId","configVersionId","idempotencyKey","payloadHash","encryptedInput","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,\'new-input\',now())',
      [id, ids.task, ids.user, ids.session, ids.config, randomUUID(), 'b'.repeat(64)],
    );
    expect(
      (await query('SELECT "skillSelectionVersion" FROM "AgentRun" WHERE id=$1', [id])).rows[0]!
        .skillSelectionVersion,
    ).toBe(2);
    await expect(
      query('INSERT INTO "UserAgentSkill" ("userId","skillId") VALUES ($1,$2)', [
        ids.user,
        randomUUID(),
      ]),
    ).rejects.toThrow();
  });
});
