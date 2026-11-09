import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import manifest from '../assets/rules/v1/rules.json';
import { otaRuleConfigSchema, type OtaRuleExample } from '../../contracts/src/ota';

// 仅服务端使用。规则发布版本中的案例随版本锁定，不从运行时文件替换历史。
export const builtinRules = manifest.map((r) => ({
  ...r,
  config: otaRuleConfigSchema.parse(r.config),
}));
export function builtinRuleSource(key: string) {
  return builtinRules.find((r) => r.key === key)?.source ?? null;
}
export async function readBuiltinRuleSource(key: string) {
  const source = builtinRuleSource(key);
  if (!source) return null;
  const bytes = await readFile(join(process.cwd(), 'packages/ota/assets/rules/v1', source.file));
  if (createHash('sha256').update(bytes).digest('hex') !== source.sha256)
    throw new Error('内置规则来源文件校验失败');
  return {
    name: source.name,
    version: source.version,
    sha256: source.sha256,
    content: bytes.toString('utf8'),
  };
}

function pairs(text: string) {
  const chars = [...text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')];
  return new Set(chars.slice(1).map((c, i) => chars[i]! + c));
}
export function selectRuleExamples(examples: OtaRuleExample[], context: string) {
  const query = pairs(context);
  if (!query.size) return [];
  return examples
    .map((example, index) => ({
      example,
      index,
      score: [...pairs(example.input)].filter((p) => query.has(p)).length,
    }))
    .filter((v) => v.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .map((v) => v.example);
}
