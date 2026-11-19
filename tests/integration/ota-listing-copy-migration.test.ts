import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { testDatabase } from '../support/database';
import { otaConfigSchema } from '../../packages/contracts/src/ota';
import { generationLimitsSchema } from '../../packages/contracts/src/generation-limits';
import { defaultPrompts } from '../../packages/ota/src/prompts';

const migration = 'prisma/migrations/202611190001_ota_listing_copy/migration.sql';

it('详情页默认提示词追加新版本；历史保留、自定义内容不覆盖，升级可重入', async () => {
  const fixture = await testDatabase();
  const db = fixture.database;
  try {
    const template = await db.otaTemplate.findUniqueOrThrow({
      where: { scene: 'listing' },
      include: { currentVersion: true, versions: true },
    });
    const old = template.versions.find((version) => version.version === 1)!;
    expect(otaConfigSchema.parse(old.config).prompt).toContain('未提供内容的模块不新增');
    expect(otaConfigSchema.parse(template.currentVersion!.config).prompt).toBe(
      defaultPrompts.listing,
    );
    const config = otaConfigSchema.parse(template.currentVersion!.config);
    const custom = await db.otaTemplateVersion.create({
      data: {
        templateId: template.id,
        version: 3,
        config: { ...config, prompt: '管理员自定义品牌文案要求。' },
      },
    });
    const draft = { ...config, prompt: '尚未发布的自定义草稿。' };
    await db.otaTemplate.update({
      where: { id: template.id },
      data: { currentVersionId: custom.id, draft, revision: { increment: 1 } },
    });
    const sql = await readFile(migration, 'utf8');
    await db.$executeRawUnsafe(sql);
    await db.$executeRawUnsafe(sql);
    const after = await db.otaTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: { versions: true },
    });
    expect(after.currentVersionId).toBe(custom.id);
    expect(after.draft).toEqual(draft);
    expect(after.versions).toHaveLength(3);
    expect(after.versions.find((version) => version.id === old.id)?.config).toEqual(old.config);
  } finally {
    await fixture.close();
  }
}, 60000);

it('仅在模板提示词符合后台字符上限时发布新默认版本并更新默认草稿', async () => {
  const fixture = await testDatabase();
  const db = fixture.database;
  try {
    const template = await db.otaTemplate.findUniqueOrThrow({
      where: { scene: 'listing' },
      include: { versions: true },
    });
    const old = template.versions.find((version) => version.version === 1)!;
    const oldConfig = otaConfigSchema.parse(old.config);
    const before = await db.otaTemplate.update({
      where: { id: template.id },
      data: { currentVersionId: old.id, draft: oldConfig, revision: { increment: 1 } },
    });
    const settings = await db.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    const limits = generationLimitsSchema.parse(settings.generationLimits);
    const constrained = { ...limits, templatePromptChars: 500 };
    await db.platformSettings.update({
      where: { id: 'default' },
      data: { generationLimits: constrained, generationRevision: { increment: 1 } },
    });
    const sql = await readFile(migration, 'utf8');
    await db.$executeRawUnsafe(sql);
    const unchanged = await db.otaTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: { versions: true },
    });
    expect(unchanged.currentVersionId).toBe(old.id);
    expect(unchanged.draft).toEqual(oldConfig);
    expect(unchanged.revision).toBe(before.revision);
    expect(unchanged.versions).toHaveLength(template.versions.length);
    const stored = await db.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(stored.generationLimits).toEqual(constrained);

    await db.platformSettings.update({
      where: { id: 'default' },
      data: {
        generationLimits: { ...limits, templatePromptChars: defaultPrompts.listing.length },
        generationRevision: { increment: 1 },
      },
    });
    await db.$executeRawUnsafe(sql);
    const published = await db.otaTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: { currentVersion: true },
    });
    expect(otaConfigSchema.parse(published.currentVersion?.config).prompt).toBe(
      defaultPrompts.listing,
    );
    expect(published.draft).toEqual({ ...oldConfig, prompt: defaultPrompts.listing });
    expect(published.revision).toBe(before.revision + 1);
  } finally {
    await fixture.close();
  }
}, 60000);
