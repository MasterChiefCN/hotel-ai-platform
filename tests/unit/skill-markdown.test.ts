import { describe, expect, it } from 'vitest';
import {
  inspectSkillMarkdown,
  exportSkillMarkdown,
  readSkillDefinition,
  skillImportSchema,
} from '../../packages/agent/src/skill-markdown';
import { configSchema, defaultConfig, enabledAgentTools } from '../../packages/agent/src/config';

const source =
  '---\ncode: garden-copy\nname: 庭院文案\ndescription: 基于真实庭院资料写文案\ntools: []\n---\n\n# 工作方法\n\n先核实事实，再完成文案。';
describe('Markdown 技能文件', () => {
  it('支持任意 .md 文件名、UTF-8 BOM、CRLF 与完整正文', () => {
    const doc = inspectSkillMarkdown({
      fileName: '庭院推广.md',
      markdown: '\uFEFF' + source.replace(/\n/g, '\r\n'),
    });
    expect(doc.config?.code).toBe('garden-copy');
    expect(doc.config?.instructions).toContain('先核实事实');
    expect(doc.config?.tools).toEqual([]);
    expect(doc.config?.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(doc.missingFields).toEqual([]);
  });
  it('普通 Markdown 可先预览，再补齐元数据，导出后重新导入不丢工作方法', () => {
    const markdown = '# 自定义方法\n\n1. 核对资料\n2. 完整交付';
    expect(inspectSkillMarkdown({ fileName: '方法.md', markdown }).missingFields).toEqual([
      'code',
      'description',
    ]);
    const first = inspectSkillMarkdown({
      fileName: '方法.md',
      markdown,
      metadata: { code: 'plain-copy', description: '管理员维护的方法' },
    }).config!;
    const second = inspectSkillMarkdown({
      fileName: '导出.md',
      markdown: exportSkillMarkdown(first),
    }).config!;
    expect(second.instructions).toBe(first.instructions);
    expect(second.name).toBe(first.name);
    expect(second.description).toBe(first.description);
  });
  it.each([
    source.replace('name: 庭院文案', 'name: 庭院文案\nname: 重复'),
    source.replace('name: 庭院文案', 'name: !custom 庭院文案'),
    source.replace(
      'name: 庭院文案\ndescription: 基于真实庭院资料写文案',
      'name: &a 庭院文案\ndescription: *a',
    ),
    source.replace('tools: []', 'tools: []\n__proto__: {admin: true}'),
    source.replace('tools: []', 'tools: [read_profile, read_profile]'),
    source.replace('tools: []', 'tools: {shell: true}'),
    '---\nname: 缺少结束符',
    source + '\0',
  ])('拒绝歧义、标签、别名、额外字段或无效正文 %#', (markdown) => {
    expect(() => inspectSkillMarkdown({ fileName: '方法.md', markdown })).toThrow();
  });
  it('完整保留超过 64 KiB 的 Markdown，拒绝路径和其他文件扩展名', () => {
    const longSource = source + '\n\n' + '酒'.repeat(22000);
    const doc = inspectSkillMarkdown({ fileName: '方法.md', markdown: longSource });
    expect(doc.config?.sourceMarkdown).toBe(longSource);
    expect(doc.config?.instructions.endsWith('酒'.repeat(22000))).toBe(true);
    for (const fileName of ['../skill.md', 'x\\skill.md', 'skill.exe', 'skill.md\0'])
      expect(skillImportSchema.safeParse({ fileName, markdown: source }).success).toBe(false);
  });
  it('旧版技能可导出为 Markdown，已移除工具不会重新开放', () => {
    const legacy = readSkillDefinition({
      code: 'legacy-copy',
      name: '旧方法',
      description: '旧版说明',
      applicability: '推广',
      instructions: '方法正文',
      deliverables: ['推广正文'],
      tools: ['read_profile', 'search_experiences'],
    });
    const doc = inspectSkillMarkdown({
      fileName: 'legacy.md',
      markdown: exportSkillMarkdown(legacy),
    });
    expect(doc.config?.instructions).toContain('推广正文');
    expect(doc.config?.tools).toEqual(['read_profile']);
    const config = configSchema.parse({
      ...defaultConfig,
      tools: ['read_profile', 'save_experience', 'delete_experience'],
      maxSkillChars: 12000,
    });
    expect(config).not.toHaveProperty('maxSkillChars');
    expect(config.tools).toEqual(['read_profile']);
    expect(enabledAgentTools(config)).not.toContain('save_experience');
    expect(configSchema.safeParse({ ...defaultConfig, tools: ['shell'] }).success).toBe(false);
  });
});
