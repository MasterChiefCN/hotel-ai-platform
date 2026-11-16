import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { testDatabase } from '../support/database';
import { configSchema, defaultConfigs } from '../../packages/operations/src/templates';

describe('运营主题规则升级：移除遗留比例并保留模板历史', () => {
  let f: Awaited<ReturnType<typeof testDatabase>>, sql: string, templateId: string;
  const legacy = '酒店本身约占七分、城市周边约占三分，';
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
      'prisma/migrations/202611150001_operations_topic_focus/migration.sql',
      'utf8',
    );
    templateId = (
      await f.database.operationTemplate.findUniqueOrThrow({ where: { scene: 'xiaohongshu' } })
    ).id;
  });
  afterAll(async () => {
    await f?.close();
  });
  it('新安装采用无固定比例的模板，原始发布版本保持不可变', async () => {
    const current = await detail();
    expect(current.currentVersion!.version).toBe(3);
    expect(configSchema.parse(current.currentVersion!.config).prompt).toBe(
      defaultConfigs.xiaohongshu.prompt,
    );
    const original = await f.database.operationTemplateVersion.findFirstOrThrow({
      where: { templateId, version: 2 },
    });
    expect(configSchema.parse(original.config).prompt).toContain(legacy);
    await expect(
      f.database.operationTemplateVersion.update({
        where: { id: original.id },
        data: { config: current.currentVersion!.config! },
      }),
    ).rejects.toThrow();
  });
  it('仅移除自定义发布内容中的旧要求，保留其他设置、草稿及所有旧版本，重复执行不新增', async () => {
    const config = configSchema.parse({
      ...defaultConfigs.xiaohongshu,
      name: '餐饮内容专用',
      prompt: `使用简洁语言。${legacy}突出用户本次提供的产品。`,
      defaultModelId: randomUUID(),
    });
    const draft = { ...config, prompt: '保留尚未发布的管理员要求。' };
    const published = await append(config);
    const later = await append({ ...config, prompt: '另一份历史版本，不能被覆盖。' });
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
      where: { scene: { not: 'xiaohongshu' } },
      orderBy: { id: 'asc' },
    });
    await f.database.$executeRawUnsafe(sql);
    const after = await detail();
    expect(after).toMatchObject({
      enabled: false,
      sort: 77,
      revision: before.revision + 1,
      draft,
      currentVersion: {
        version: later.version + 1,
        config: { ...config, prompt: '使用简洁语言。突出用户本次提供的产品。' },
      },
    });
    for (const original of [published, later])
      expect(
        await f.database.operationTemplateVersion.findUniqueOrThrow({ where: { id: original.id } }),
      ).toEqual(original);
    expect(
      await f.database.operationTemplate.findMany({
        where: { scene: { not: 'xiaohongshu' } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(others);
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual(after);
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
  it('仅草稿含遗留要求时原位清理该条内容，不创建发布版本', async () => {
    const current = await detail();
    const draft = {
      ...configSchema.parse(current.currentVersion!.config),
      prompt: `保留新的风格。${legacy}保留新的结尾。`,
    };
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
      draft: { ...draft, prompt: '保留新的风格。保留新的结尾。' },
    });
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
  it('已移除旧要求的自定义内容和草稿不发生变化', async () => {
    const before = await detail();
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual(before);
    expect(await f.database.operationTemplateVersion.count()).toBe(count);
  });
  it.each(
    [legacy, `${legacy}\n\t${legacy}`, `${legacy}\u00a0\ufeff\u3000${legacy}`].flatMap((prompt) => [
      { published: true, draft: false, prompt },
      { published: false, draft: true, prompt },
      { published: true, draft: true, prompt },
    ]),
  )('清理后只剩空白时发布内容和草稿仍有效且重复执行不新增：%j', async (target) => {
    const minimal = configSchema.parse({
      ...defaultConfigs.xiaohongshu,
      prompt: target.prompt,
    });
    const version = await append(target.published ? minimal : defaultConfigs.xiaohongshu);
    await f.database.operationTemplate.update({
      where: { id: templateId },
      data: {
        currentVersionId: version.id,
        draft: target.draft ? minimal : { ...defaultConfigs.xiaohongshu },
        revision: { increment: 1 },
      },
    });
    const before = await detail();
    const count = await f.database.operationTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    const after = await detail();
    const fallback = { ...minimal, prompt: '围绕本次主题完成内容。' };
    expect(configSchema.parse(after.currentVersion!.config)).toEqual(
      target.published ? fallback : defaultConfigs.xiaohongshu,
    );
    expect(configSchema.parse(after.draft)).toEqual(
      target.draft ? fallback : defaultConfigs.xiaohongshu,
    );
    expect(after.revision).toBe(before.revision + 1);
    expect(after.currentVersionId === version.id).toBe(!target.published);
    expect(await f.database.operationTemplateVersion.count()).toBe(
      count + Number(target.published),
    );
    expect(
      await f.database.operationTemplateVersion.findUniqueOrThrow({ where: { id: version.id } }),
    ).toEqual(version);
    await f.database.$executeRawUnsafe(sql);
    expect(await detail()).toEqual(after);
    expect(await f.database.operationTemplateVersion.count()).toBe(
      count + Number(target.published),
    );
  });
});
