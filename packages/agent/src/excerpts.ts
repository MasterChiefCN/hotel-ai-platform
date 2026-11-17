import { fail } from './service';

export function boundedExcerpt(content: string, offset: number, maximum: number | null) {
  if (offset > content.length) fail('原文位置超出范围', 400);
  const result = (length: number) => ({
    content: content.slice(offset, offset + length),
    offset,
    nextOffset: offset + length < content.length ? offset + length : null,
    totalChars: content.length,
    truncated: offset + length < content.length,
  });
  if (maximum === null) return result(content.length - offset);
  if (JSON.stringify(result(0)).length > maximum) fail('工具结果上限不足以容纳原文索引', 400);
  let lo = 0,
    hi = content.length - offset;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (JSON.stringify(result(mid)).length <= maximum) lo = mid;
    else hi = mid - 1;
  }
  if (!lo && content.length > offset) fail('工具结果上限不足以读取原文', 400);
  return result(lo);
}
