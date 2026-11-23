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
    await query('UPDATE "AgentRun" SET status=\'SUCCEEDED\' WHERE id=$1', [id]);
    await expect(
      query('INSERT INTO "UserAgentSkill" ("userId","skillId") VALUES ($1,$2)', [
        ids.user,
        randomUUID(),
      ]),
    ).rejects.toThrow();
  });

  it('迁移仅保留正在使用的 Markdown，草稿独有的技能保留停用，并清理旧的执行副本', async () => {
    const currentMigration = '202611230006_current_agent_skills';
    for (const folder of (await migrationFolders()).filter(
      (f) => f > upgrade && f < currentMigration,
    ))
      await execute(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));

    const currentId = randomUUID();
    const current = { ...definition, instructions: '当前发布的工作方法', tools: [] };
    const draftId = randomUUID();
    const draftOnly = { ...current, code: 'draft-only', instructions: '仅有的技能内容' };
    await query(
      'INSERT INTO "AgentSkillVersion" (id,"skillId",version,config) VALUES ($1,$2,2,$3::jsonb)',
      [currentId, ids.skill, JSON.stringify(current)],
    );
    await query(
      'UPDATE "AgentSkill" SET "currentVersionId"=$1,draft=$2::jsonb,revision=revision+1,"autoSelectable"=true WHERE id=$3',
      [currentId, JSON.stringify({ ...definition, instructions: '单独未发布的草稿' }), ids.skill],
    );
    await query(
      'INSERT INTO "AgentSkill" (id,code,draft,"updatedAt") VALUES ($1,$2,$3::jsonb,now())',
      [draftId, draftOnly.code, JSON.stringify(draftOnly)],
    );
    await query('INSERT INTO "UserAgentSkill" ("userId","skillId",enabled) VALUES ($1,$2,true)', [
      ids.user,
      ids.skill,
    ]);
    await query('UPDATE "AgentRun" SET "encryptedContext"=$1 WHERE id=$2', [
      'obsolete-cache',
      ids.run,
    ]);
    await query(
      'INSERT INTO "AgentStep" (id,"runId","userId",key,name,status,"encryptedInput","encryptedOutput","updatedAt") VALUES ($1,$2,$3,\'load\',\'load_skill\',\'SUCCEEDED\',\'old-input\',\'old-skill\',now())',
      [randomUUID(), ids.run, ids.user],
    );
    const queued = randomUUID();
    const retained = randomUUID();
    for (const [id, versionId] of [
      [queued, ids.version],
      [retained, currentId],
    ]) {
      await query(
        'INSERT INTO "AgentRun" (id,"taskId","userId","sessionId","configVersionId","idempotencyKey","payloadHash","encryptedInput","skillCatalog","updatedAt",status) VALUES ($1,$2,$3,$4,$5,$6,$7,\'opaque\',$8::jsonb,now(),$9)',
        [
          id,
          ids.task,
          ids.user,
          ids.session,
          ids.config,
          randomUUID(),
          'c'.repeat(64),
          JSON.stringify([
            {
              id: ids.skill,
              versionId,
              name: definition.name,
              version: 2,
              description: '',
              applicability: '',
              exclusions: '',
            },
          ]),
          id === queued ? 'QUEUED' : 'SUCCEEDED',
        ],
      );
    }

    await execute(await readFile(`prisma/migrations/${currentMigration}/migration.sql`, 'utf8'));
    expect(
      (await query('SELECT to_regclass(\'"AgentSkillVersion"\') AS name')).rows[0]!.name,
    ).toBeNull();
    expect(
      (await query('SELECT * FROM "AgentSkill" WHERE id=$1', [ids.skill])).rows[0],
    ).toMatchObject({ config: current, contentId: currentId, enabled: true, autoSelectable: true });
    expect(
      (await query('SELECT * FROM "AgentSkill" WHERE id=$1', [draftId])).rows[0],
    ).toMatchObject({ config: draftOnly, enabled: false });
    expect((await query('SELECT * FROM "UserAgentSkill"')).rows).toHaveLength(1);
    expect((await query('SELECT * FROM "AgentRun" WHERE id=$1', [ids.run])).rows[0]).toMatchObject({
      status: 'SUCCEEDED',
      skillContextPurged: true,
      encryptedContext: null,
      skillCatalog: [],
    });
    expect((await query('SELECT * FROM "AgentRun" WHERE id=$1', [queued])).rows[0]).toMatchObject({
      status: 'STOPPED',
      errorCode: 'SKILL_CHANGED',
      skillCatalog: [],
    });
    expect((await query('SELECT * FROM "AgentRun" WHERE id=$1', [retained])).rows[0]).toMatchObject(
      { status: 'SUCCEEDED', skillContextPurged: false, skillCatalog: [{ versionId: currentId }] },
    );
    expect((await query('SELECT * FROM "AgentRunSkill"')).rows).toEqual([]);
    expect((await query('SELECT * FROM "AgentStep" WHERE "runId"=$1', [ids.run])).rows).toEqual([]);
    expect(
      (await query('SELECT "encryptedContent" FROM "AgentMessage" WHERE id=$1', [ids.message]))
        .rows[0],
    ).toEqual({ encryptedContent: 'opaque-message' });
  });
});
