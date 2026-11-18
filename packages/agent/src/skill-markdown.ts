import { createHash } from 'node:crypto';
import { parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { withoutRemovedTools } from './config';
import { skillSchema, type SkillDefinition } from '../../contracts/src/agent-capabilities';

export const skillFileBytes = 64 * 1024;
const metadataSchema = skillSchema
  .pick({
    code: true,
    name: true,
    description: true,
    keywords: true,
    category: true,
    tools: true,
  })
  .partial()
  .strict();
export const skillImportSchema = z
  .object({
    fileName: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[^/\\]+\.md$/i, '请选择 .md 文件')
      .refine(
        (value) => [...value].every((char) => char.charCodeAt(0) >= 32),
        '文件名不能包含控制字符',
      ),
    markdown: z.string().min(1),
    metadata: metadataSchema.optional(),
  })
  .strict();

export function inspectSkillMarkdown(input: z.infer<typeof skillImportSchema>) {
  if (Buffer.byteLength(input.markdown, 'utf8') > skillFileBytes)
    throw new Error('技能文件不能超过 64 KiB');
  const source = input.markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (source.includes('\0') || source.includes('\uFFFD'))
    throw new Error('请使用有效的 UTF-8 文本');
  let body = source;
  let header: unknown = {};
  const hasFrontmatter = /^---[ \t]*\n/.test(source);
  if (hasFrontmatter) {
    const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(source);
    if (!match) throw new Error('Markdown 文件头缺少结束的 ---');
    const doc = parseDocument(match[1]!, { uniqueKeys: true, strict: true });
    if (doc.errors.length || doc.warnings.length)
      throw new Error('技能文件头格式错误：' + (doc.errors[0] ?? doc.warnings[0])?.message);
    header = doc.toJS({ maxAliasCount: 0 }) as unknown;
    body = source.slice(match[0].length);
  }
  const metadata = metadataSchema.parse({
    ...metadataSchema.parse(header ?? {}),
    ...input.metadata,
  });
  if (!metadata.name) metadata.name = /^#\s+(.+)$/m.exec(body)?.[1]?.trim().slice(0, 80);
  const missingFields = (['code', 'name', 'description'] as const).filter((key) => !metadata[key]);
  if (!body.trim()) throw new Error('技能工作方法不能为空');
  const config = missingFields.length
    ? null
    : skillSchema.parse({
        ...metadata,
        schemaVersion: 2,
        instructions: body.trim(),
        sourceMarkdown: source,
        sourceFileName: input.fileName,
        contentHash: createHash('sha256')
          .update(JSON.stringify({ source, metadata }))
          .digest('hex'),
      });
  return { config, metadata, missingFields, instructions: body.trim(), hasFrontmatter };
}

export function skillInstructions(config: SkillDefinition) {
  if (config.schemaVersion === 2) return config.instructions;
  const sections: [string, string[]][] = [
    ['必要资料', config.requiredInputs],
    ['可选资料', config.optionalInputs],
    ['交付要求', config.deliverables],
    ['检查项', config.checks],
    ['示例', config.examples],
  ];
  return [
    `# ${config.name}`,
    config.description,
    config.applicability ? `适用场景：${config.applicability}` : '',
    config.exclusions ? `不适用场景：${config.exclusions}` : '',
    config.instructions,
    ...sections
      .filter(([, values]) => values.length)
      .map(([name, values]) => `## ${name}\n\n${values.map((v) => '- ' + v).join('\n')}`),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function exportSkillMarkdown(config: SkillDefinition) {
  const metadata = {
    code: config.code,
    name: config.name,
    description: config.description,
    ...(config.keywords?.length ? { keywords: config.keywords } : {}),
    category: config.category,
    tools: config.tools,
  };
  // Rebuild the header so metadata supplied for plain Markdown also survives export/import.
  return '---\n' + stringify(metadata) + '---\n\n' + skillInstructions(config) + '\n';
}

export function readSkillDefinition(value: unknown): SkillDefinition {
  const raw = z.object({ tools: z.unknown().optional() }).passthrough().parse(value);
  return skillSchema.parse({ ...raw, tools: withoutRemovedTools(raw.tools) });
}
