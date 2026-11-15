import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { testDatabase } from '../support/database';
import { configSchema, defaultConfigs } from '../../packages/operations/src/templates';

describe('直播模板升级：围绕推广对象并保留历史与自定义设置', () => {
  let f: Awaited<ReturnType<typeof testDatabase>>,
    sql: string,
    templateId: string,
    legacy: ReturnType<typeof configSchema.parse>;
  const detail = () =>
    f.database.operationTemplate.findUniqueOrThrow({
      where: { id: templateId },
      include: { currentVersion: true },
    });
  async function append(config: ReturnType<typeof configSchema.parse>) {
    const latest = await f.database.operationTemplateVersion.findFirstOrThrow({
      where: { templateId },
      orderBy: { version: 'desc' },
    });
    return f.database.operationTemplateVersion.create({
      data: { templateId, version: latest.version + 1, config },
    });
  }
  beforeAll(async () => {
    f = await testDatabase();
    sql = await readFile(
      'prisma/migrations/202611150002_operations_live_focus/migration.sql',
      'utf8',
    );
    templateId = (
      await f.database.operationTemplate.findUniqueOrThrow({ where: { scene: 'live' } })
    ).id;
    legacy = configSchema.parse(
      (
        await f.database.operationTemplateVersion.findFirstOrThrow({
          where: { templateId, version: 2 },
        })
      ).config,
    );
  });
  afterAll(async () => {
    await f?.close();
  });
  it('新安装使用通用直播模板，旧发布版本仍不可变', async () => {
    const current = await detail();
    expect(current.currentVersion!.version).toBe(3);
    expect(configSchema.parse(current.currentVersion!.config)).toEqual(defaultConfigs.live);
    expect(legacy.sections).toContain('房型与套餐讲解');
    const original = await f.database.operationTemplateVersion.findFirstOrThrow({
      where: { templateId, version: 2 },
    });
    await expect(
      f.database.operationTemplateVersion.update({
        where: { id: original.id },
        data: { config: current.currentVersion!.config! },
      }),
    ).rejects.toThrow();
  });
  it('替换已知旧文案和栏目，保留其他定制及全部版本，重复执行不追加', async () => {
    const config = {
      ...legacy,
      name: '企业服务直播',
      prompt: `保留管理员的开场要求。${legacy.prompt}保留管理员的结尾要求。`,
      defaultModelId: randomUUID(),
    };
    const draft = {
      ...config,
      description: '待发布的自定义说明',
      prompt: '保留管理员尚未发布的讲解要求。',
      sections: ['自定义开场', '房型与套餐讲解', '下单引导'],
    };
    const published = await append(config);
    const later = await append({ ...config, prompt: '后续历史版本不被改写。' });
    await f.database.operationTemplate.update({
      where: { id: templateId },
      data: {
        currentVersionId: published.id,
        enabled: false,
        sort: 77,
        revision: { increment: 1 },
        draft,
      },
    });
    const before = await detail();
    const others = await f.database.operationTemplate.findMany({
      where: { scene: { not: 'live' } },
      orderBy: { id: 'asc' },
    });
    await f.database.$executeRawUnsafe(sql);
    const after = await detail();
    expect(after).toMatchObject({
      enabled: false,
      sort: 77,
      revision: before.revision + 1,
      draft: { ...draft, sections: ['自定义开场', '介绍与卖点讲解', '行动引导'] },
      currentVersion: {
        version: later.version + 1,
        config: {
          ...config,
          prompt: `保留管理员的开场要求。${defaultConfigs.live.prompt}保留管理员的结尾要求。`,
          description: defaultConfigs.live.description,
          sections: defaultConfigs.live.sections,
        },
      },
    });
    for (const version of [published, later])
      expect(
        await f.database.operationTemplateVersion.findUniqueOrThrow({ where: { id: version.id } }),
      ).toEqual(version);
    expect(
      await f.database.operationTemplate.findMany({
        where: { scene: { not: 'live' } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(others);
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual(after);
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
  it('仅草稿保留旧要求时只升级草稿，不切换发布指针或增加版本', async () => {
    const draft = { ...legacy, name: '待发布直播稿' };
    await f.database.operationTemplate.update({
      where: { id: templateId },
      data: { draft, revision: { increment: 1 } },
    });
    const before = await detail();
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual({
      ...before,
      revision: before.revision + 1,
      draft: {
        ...draft,
        prompt: defaultConfigs.live.prompt,
        description: defaultConfigs.live.description,
        sections: defaultConfigs.live.sections,
      },
    });
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
  it('未含内置旧要求的自定义模板与草稿完全保留', async () => {
    const config = configSchema.parse({
      ...defaultConfigs.live,
      description: '管理员自定义服务讲解',
      prompt: '以参会人的真实需求介绍会务服务。',
      sections: ['参会场景', '服务介绍', '咨询方式'],
    });
    const version = await append(config);
    await f.database.operationTemplate.update({
      where: { id: templateId },
      data: { currentVersionId: version.id, draft: config, revision: { increment: 1 } },
    });
    const before = await detail();
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual(before);
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
});
