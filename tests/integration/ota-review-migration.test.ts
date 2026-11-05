import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { testDatabase } from '../support/database';
import { otaConfigSchema } from '../../packages/contracts/src/ota';
import { defaultPrompts } from '../../packages/ota/src/prompts';

describe('差评建议模板升级', () => {
  let f: Awaited<ReturnType<typeof testDatabase>>, sql: string;
  beforeAll(async () => {
    f = await testDatabase();
    sql = await readFile('prisma/migrations/202611050005_review_advice/migration.sql', 'utf8');
  });
  afterAll(async () => {
    await f?.close();
  });
  it('新环境启用新版差评提示词，原始版本不可变且其他模板不变', async () => {
    const templates = await f.database.otaTemplate.findMany({ include: { currentVersion: true } });
    const review = templates.find((t) => t.scene === 'review')!;
    expect(review.currentVersion!.version).toBe(2);
    expect(otaConfigSchema.parse(review.currentVersion!.config).prompt).toBe(defaultPrompts.review);
    expect(
      templates.filter((t) => t.scene !== 'review').every((t) => t.currentVersion!.version === 1),
    ).toBe(true);
    await expect(
      f.database.otaTemplateVersion.update({
        where: { id: review.currentVersionId! },
        data: { config: {} },
      }),
    ).rejects.toThrow();
  });
  it('升级内置提示词时保留名称、默认模型、禁用状态和自定义草稿，重复执行不追加版本', async () => {
    const template = await f.database.otaTemplate.findUniqueOrThrow({ where: { scene: 'review' } });
    const original = await f.database.otaTemplateVersion.findFirstOrThrow({
      where: { templateId: template.id, version: 1 },
    });
    const config = {
      ...otaConfigSchema.parse(original.config),
      name: '酒店专用回复',
      defaultModelId: randomUUID(),
    };
    const draft = { ...config, prompt: '保留管理员尚未发布的写作要求。' };
    const before = await f.database.otaTemplateVersion.create({
      data: { templateId: template.id, version: 3, config },
    });
    await f.database.otaTemplate.update({
      where: { id: template.id },
      data: { currentVersionId: before.id, enabled: false, draft },
    });
    await f.database.$executeRawUnsafe(sql);
    const updated = await f.database.otaTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: { currentVersion: true },
    });
    expect(updated.currentVersion!.config).toEqual({ ...config, prompt: defaultPrompts.review });
    expect(updated.enabled).toBe(false);
    expect(updated.draft).toEqual(draft);
    expect(
      (await f.database.otaTemplateVersion.findUniqueOrThrow({ where: { id: before.id } })).config,
    ).toEqual(config);
    const count = await f.database.otaTemplateVersion.count();
    await f.database.$executeRawUnsafe(sql);
    expect(await f.database.otaTemplateVersion.count()).toBe(count);
  });
  it('管理员已发布的自定义模板不被迁移覆盖', async () => {
    const template = await f.database.otaTemplate.findUniqueOrThrow({ where: { scene: 'review' } });
    const config = otaConfigSchema.parse({
      name: '自定义差评',
      description: '',
      prompt: '使用温和语气。',
    });
    const custom = await f.database.otaTemplateVersion.create({
      data: { templateId: template.id, version: 5, config },
    });
    await f.database.otaTemplate.update({
      where: { id: template.id },
      data: { currentVersionId: custom.id },
    });
    const before = await f.database.otaTemplate.findUniqueOrThrow({ where: { id: template.id } });
    await f.database.$executeRawUnsafe(sql);
    expect(await f.database.otaTemplate.findUniqueOrThrow({ where: { id: template.id } })).toEqual(
      before,
    );
  });
});
