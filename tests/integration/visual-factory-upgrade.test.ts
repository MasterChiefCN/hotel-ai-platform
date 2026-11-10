import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { migrationFolders } from '../support/migrations';
import { visualConfigSchema } from '../../packages/visual-factory/src/templates';
import {
  visualCategoryName,
  visualScenes,
  type VisualConfig,
  type VisualScene,
} from '../../packages/contracts/src/visual-factory';

const upgrade = '202611060001_visual_action_cards',
  newKeys = [
    'room-daylight',
    'room-bedding',
    'room-tidy',
    'lobby-floor',
    'meeting-desk',
    'meeting-night',
    'facade-sky',
    'facade-front',
  ],
  base = (patch: Partial<VisualConfig>): VisualConfig => ({
    name: '探针卡片',
    description: '验证约束用的说明',
    prompt: '验证约束用的提示词。',
    styles: ['自然通透'],
    defaultStyle: '自然通透',
    defaultModelId: null,
    ...patch,
  });

describe('视图工厂动作卡片升级：八张新卡上线，内置卡片补齐板块名，只停用仍是内置版的三张位置卡', () => {
  let pg: Client | undefined, embedded: PGlite | undefined;
  const schema = `visual_upgrade_${randomUUID().replaceAll('-', '')}`;
  const customVersion = randomUUID();
  const query = (sql: string, params: unknown[] = []) =>
    pg ? pg.query(sql, params) : embedded!.query(sql, params);
  const execute = (sql: string) => (pg ? pg.query(sql) : embedded!.exec(sql));
  const rows = async (sql: string, params: unknown[] = []) => (await query(sql, params)).rows;
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pg = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    } else {
      embedded = await PGlite.create();
      await embedded.exec(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    }
    const folders = await migrationFolders();
    for (const folder of folders.filter((f) => f !== upgrade))
      await execute(await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8'));
    // 模拟线上管理员已经做过的三种改动：发布第 2 版、改启停与排序、留未发布草稿。
    await rows(
      `INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
       SELECT $1,v."templateId",2,jsonb_set(v.config,'{name}',to_jsonb('管理员改过的客房卡'::text))
       FROM "VisualTemplateVersion" v JOIN "VisualTemplate" t ON t.id=v."templateId"
       WHERE t."key"='room-guest' AND v.id=t."currentVersionId"`,
      [customVersion],
    );
    await rows(
      `UPDATE "VisualTemplate" SET "currentVersionId"=$1,enabled=false,sort=77,revision=revision+1
       WHERE "key"='room-guest'`,
      [customVersion],
    );
    await rows(
      `UPDATE "VisualTemplate" SET enabled=false,sort=88,revision=revision+1
       WHERE "key"='promo-activity'`,
    );
    await rows(
      `UPDATE "VisualTemplate" SET draft=$1::jsonb,revision=revision+1 WHERE "key"='room-lobby'`,
      [JSON.stringify(base({ name: '大堂草稿', category: '自定义板块' }))],
    );
    await rows(
      `UPDATE "VisualTemplate" SET enabled=false,revision=revision+1 WHERE "key"='room-facade'`,
    );
    await execute(await readFile(`prisma/migrations/${upgrade}/migration.sql`, 'utf8'));
  });
  afterAll(async () => {
    if (pg) {
      await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  });
  it('八张新卡片可用，板块齐全，配置能被前台的 schema 解析', async () => {
    const list = await rows(
      `SELECT t."key",t.scene,t.enabled,t.sort,t.revision,v.version,v.config
       FROM "VisualTemplate" t JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
       WHERE t."key"=ANY($1::varchar[]) ORDER BY t.sort`,
      [newKeys],
    );
    expect(list.map((r) => r.key)).toEqual(newKeys);
    for (const r of list)
      expect(r).toMatchObject({ scene: 'room', enabled: true, revision: 1, version: 1 });
    // 前台每次读 catalog() 都会走这个 schema，键缺失或类型不对会让所有用户打开页面就报错。
    const configs = list.map((r) => visualConfigSchema.parse(r.config));
    expect(configs.map((c) => c.category)).toEqual([
      '客房',
      '客房',
      '客房',
      '大厅',
      '会议室',
      '会议室',
      '外立面',
      '外立面',
    ]);
    expect(new Set(configs.map((c) => c.name)).size).toBe(8);
    for (const c of configs) {
      expect(c.styles.length).toBeGreaterThan(0);
      expect(c.styles).toContain(c.defaultStyle);
      expect(c.defaultModelId).toBeNull();
      // description 会原样预填进用户的描述框，所以必须是能直接执行的一句要求。
      expect(c.description.length).toBeGreaterThan(10);
      expect(c.prompt.length).toBeGreaterThan(30);
    }
  });
  it('管理员发布过的第 2 版不被改动', async () => {
    const [r] = await rows(
      `SELECT t."currentVersionId" AS pointer,t.enabled,t.sort,t.revision,v.version,v.config,
        (SELECT count(*)::int FROM "VisualTemplateVersion" WHERE "templateId"=t.id) AS versions
       FROM "VisualTemplate" t JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
       WHERE t."key"='room-guest'`,
    );
    expect(r).toMatchObject({
      pointer: customVersion,
      enabled: false,
      sort: 77,
      revision: 2,
      version: 2,
      versions: 2,
    });
    expect(visualConfigSchema.parse(r.config).name).toBe('管理员改过的客房卡');
  });
  it('管理员的启停、排序与草稿都保留', async () => {
    const [activity] = await rows(
      `SELECT enabled,sort,revision FROM "VisualTemplate" WHERE "key"='promo-activity'`,
    );
    // 手动调过启停/排序的模板也不自动追加或切换版本。
    expect(activity).toEqual({ enabled: false, sort: 88, revision: 2 });
    const [lobby] = await rows(
      `SELECT enabled,sort,revision,draft,"currentVersionId" AS pointer
       FROM "VisualTemplate" WHERE "key"='room-lobby'`,
    );
    expect(lobby).toMatchObject({ enabled: true, sort: 1, revision: 2 });
    expect(lobby.draft).toMatchObject({ name: '大堂草稿', category: '自定义板块' });
    const [facade] = await rows(
      `SELECT enabled,revision,draft,"currentVersionId" AS pointer
       FROM "VisualTemplate" WHERE "key"='room-facade'`,
    );
    expect(facade).toMatchObject({ enabled: false, revision: 2, draft: null });
    // 三张位置卡仍指向原来的第 1 版，历史创作和已排队任务用的还是老配置。
    expect(
      await rows(
        `SELECT t."key",v.version FROM "VisualTemplate" t
         JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
         WHERE t."key"=ANY($1::varchar[]) ORDER BY t."key"`,
        [['room-guest', 'room-lobby', 'room-facade']],
      ),
    ).toEqual([
      { key: 'room-facade', version: 1 },
      { key: 'room-guest', version: 2 },
      { key: 'room-lobby', version: 1 },
    ]);
  });
  it('餐饮与营销的内置卡片只多出板块名，其余配置逐字不变；自由创作不动', async () => {
    const list = await rows(
      `SELECT t."key",t.enabled,t.sort,t.revision,v.version,
        v.config - 'category' AS rest, v1.config AS seed,
        v.config->>'category' AS category
       FROM "VisualTemplate" t
       JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
       JOIN "VisualTemplateVersion" v1 ON v1."templateId"=t.id AND v1.version=1
       WHERE t.scene IN ('food','promo','free') ORDER BY t."key"`,
    );
    expect(list.map((r) => r.key)).toEqual([
      'food-dish',
      'food-meal',
      'food-space',
      'free-general',
      'promo-activity',
      'promo-brand',
      'promo-festival',
    ]);
    expect(Object.fromEntries(list.map((r) => [r.key, r.category]))).toEqual({
      'food-dish': '菜品',
      'food-meal': '菜品',
      'food-space': '室内环境',
      // 自由创作是平铺的一层，没有板块标签，所以内置卡片不补 category。
      'free-general': null,
      'promo-activity': null,
      'promo-brand': '品牌宣传',
      'promo-festival': '节日营销',
    });
    for (const r of list) {
      // 新版本除了多一个 category 键，名称、说明、提示词与风格必须和内置第 1 版一模一样。
      expect(r.rest).toEqual(r.seed);
      expect(r.version).toBe(['free-general', 'promo-activity'].includes(r.key as string) ? 1 : 2);
    }
    // promo-activity 的启停与排序是上面模拟改出来的，其余仍是种子值。
    expect(Object.fromEntries(list.map((r) => [r.key, [r.enabled, r.sort]]))).toEqual({
      'food-dish': [true, 3],
      'food-meal': [true, 4],
      'food-space': [true, 5],
      'free-general': [true, 9],
      'promo-activity': [false, 88],
      'promo-brand': [true, 8],
      'promo-festival': [true, 7],
    });
  });
  it('启用卡片仍覆盖四个场景，营销至少留一张供助手取用', async () => {
    const list = await rows(
      `SELECT t.scene,v.config FROM "VisualTemplate" t
       JOIN "VisualTemplateVersion" v ON v.id=t."currentVersionId"
       WHERE t.enabled ORDER BY t.sort,t."key"`,
    );
    const tabRow = (scene: VisualScene) =>
      Array.from(
        new Set(
          list
            .filter((r) => r.scene === scene)
            .map((r) =>
              visualCategoryName(
                r.scene as VisualScene,
                visualConfigSchema.parse(r.config as unknown as VisualConfig).category,
              ),
            ),
        ),
      );
    expect(list).toHaveLength(15);
    // 第 2 层的标签行只取本场景卡片的板块，所以这里按场景断言用户看到的标签顺序。
    expect(tabRow('room')).toEqual(['客房', '客房与空间', '大厅', '会议室', '外立面']);
    expect(tabRow('food')).toEqual(['菜品', '室内环境']);
    expect(tabRow('promo')).toEqual(['节日营销', '品牌宣传']);
    expect(tabRow('free')).toEqual(['自由创作']);
    expect(new Set(list.map((r) => r.scene))).toEqual(
      new Set(visualScenes.map((s) => s.id) as readonly VisualScene[]),
    );
    expect(list.filter((r) => r.scene === 'promo')).toHaveLength(2);
    expect(list.filter((r) => r.scene === 'room')).toHaveLength(9);
  });
  it('产品约束继续拦住不合格的卡片配置', async () => {
    const templateId = randomUUID();
    await rows(
      `INSERT INTO "VisualTemplate" (id,"key",scene,sort) VALUES ($1,'upgrade-probe','room',900)`,
      [templateId],
    );
    const write = (config: VisualConfig) =>
      query(
        `INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config) VALUES ($1,$2,1,$3::jsonb)`,
        [randomUUID(), templateId, JSON.stringify(config)],
      );
    // 库里拦不住缺键的配置（NULL 让 CHECK 直接放行），所以由应用层 schema 兜住。
    expect(() => visualConfigSchema.parse({ name: '缺提示词', styles: ['自然通透'] })).toThrow();
    for (const config of [
      base({ styles: Array.from({ length: 9 }, (_, i) => '风格' + i), defaultStyle: '风格0' }),
      base({ styles: ['自然通透'], defaultStyle: '柔和暖光' }),
      base({ name: '' }),
    ])
      await expect(write(config)).rejects.toThrow();
    const stored = await rows(
      `INSERT INTO "VisualTemplateVersion" (id,"templateId",version,config)
       VALUES ($1,$2,1,$3::jsonb) RETURNING config`,
      [randomUUID(), templateId, JSON.stringify(base({ category: '自定义板块' }))],
    );
    expect(stored[0].config.category).toBe('自定义板块');
    expect(() => visualConfigSchema.parse(base({ category: '板'.repeat(21) }))).toThrow();
    expect(visualConfigSchema.parse(base({ category: '板'.repeat(20) })).category).toHaveLength(20);
  });
});
