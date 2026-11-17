import type { SearchSource } from '../../contracts/src/agent';
import { otaPlatforms } from '../../contracts/src/ota';
import { toolLabels } from './config';

export interface StepSummarySource {
  id: string;
  name: string;
  status: string;
  encryptedInput: string;
  encryptedOutput: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function clipSummary(value: string, max = 34) {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeRead(
  id: string,
  encrypted: string | null,
  open: <T>(key: string, value: string) => T,
): unknown {
  if (!encrypted) return null;
  try {
    return open<unknown>(id, encrypted);
  } catch {
    return null;
  }
}

const timeRangeLabels: Record<string, string> = {
  day: '近1天',
  week: '近1周',
  month: '近1月',
  year: '近1年',
};

const memoryModeLabels: Record<string, string> = {
  append: '补充',
  edit: '局部修改',
  replace: '替换',
  clear: '清空',
};

const otaSceneLabels: Record<string, string> = {
  review: '差评管理',
  incident: '异常报备',
  listing: '详情优化',
};

const outcomeLabels: Record<string, string> = {
  complete: '全部交付已完成',
  needs_input: '等待补充前提',
  partial: '阶段性交付已完成',
};

function stepDetail(
  step: StepSummarySource,
  open: <T>(key: string, value: string) => T,
  sources: SearchSource[],
): string | undefined {
  const input = asRecord(safeRead(step.id, step.encryptedInput, open));
  const rawOutput = safeRead(step.id, step.encryptedOutput, open);
  const output = asRecord(rawOutput);

  switch (step.name) {
    case 'planner': {
      const toolCalls = Array.isArray(output?.toolCalls) ? output.toolCalls : [];
      if (toolCalls.length) {
        const names = toolCalls
          .map((call) => {
            const name = asRecord(call)?.name;
            return typeof name === 'string'
              ? (toolLabels[name as keyof typeof toolLabels] ?? name)
              : '';
          })
          .filter(Boolean);
        if (names.length)
          return (
            '调度：' +
            names.slice(0, 2).join('、') +
            (names.length > 2 ? ' 等' + names.length + '项' : '')
          );
      }
      if (step.status === 'WAITING' || step.status === 'PENDING') return '正在组织回复内容';
      if (step.status === 'SUCCEEDED') return '生成交付正文';
      return undefined;
    }
    case 'read_profile': {
      const profile = asRecord(output?.hotelProfile);
      const name = typeof profile?.name === 'string' ? clipSummary(profile.name, 20) : '';
      return name ? '已载入「' + name + '」档案' : '已载入酒店档案与偏好';
    }
    case 'web_search': {
      const query = typeof input?.query === 'string' ? clipSummary(input.query, 28) : '';
      const range =
        typeof input?.timeRange === 'string' ? (timeRangeLabels[input.timeRange] ?? '') : '';
      const count = Array.isArray(output?.sources) ? output.sources.length : null;
      return (
        [
          query ? '「' + query + '」' : '',
          range,
          count !== null ? (count > 0 ? '命中 ' + count + ' 条' : '无结果') : '',
          output?.cached === true ? '缓存' : '',
        ]
          .filter(Boolean)
          .join(' · ') || undefined
      );
    }
    case 'read_webpage': {
      const sourceId = typeof input?.sourceId === 'string' ? input.sourceId : '';
      const src = sources.find((item) => item.id === sourceId);
      return src ? '[' + src.number + '] ' + clipSummary(src.title, 28) : '读取检索来源正文';
    }
    case 'find_materials': {
      const query = typeof input?.search === 'string' ? clipSummary(input.search, 20) : '';
      const total = typeof output?.total === 'number' ? output.total : null;
      return [
        query ? '「' + query + '」' : '全部素材',
        total !== null ? '匹配 ' + total + ' 项' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'understand_material': {
      const tags = Array.isArray(output?.tags)
        ? output.tags.filter((tag): tag is string => typeof tag === 'string')
        : [];
      return tags.length ? '标签：' + tags.slice(0, 4).join('、') : '分析所选素材内容';
    }
    case 'load_skill': {
      const cfg = asRecord(output?.config);
      const name = typeof cfg?.name === 'string' ? clipSummary(cfg.name, 24) : '';
      return name ? '已加载「' + name + '」' : '加载业务技能';
    }
    case 'update_task_plan': {
      const plan = output ?? input;
      const items = Array.isArray(plan?.items) ? plan.items : [];
      if (!items.length) return undefined;
      const done = items.filter((item) => asRecord(item)?.status === 'DONE').length;
      const missing = Array.isArray(plan?.missingInputs) ? plan.missingInputs.length : 0;
      return ['进展 ' + done + '/' + items.length, missing ? missing + ' 项待补充' : '']
        .filter(Boolean)
        .join(' · ');
    }
    case 'finish_run': {
      const outcome =
        typeof (output?.outcome ?? input?.outcome) === 'string'
          ? String(output?.outcome ?? input?.outcome)
          : '';
      return outcomeLabels[outcome];
    }
    case 'propose_action': {
      const title = typeof input?.title === 'string' ? clipSummary(input.title, 24) : '';
      return title ? '建议：' + title : '生成创作建议';
    }
    case 'generate_image':
    case 'revise_image': {
      const size =
        input?.size === 'auto' ? '自动尺寸' : typeof input?.size === 'string' ? input.size : '';
      const text =
        typeof input?.description === 'string'
          ? input.description
          : typeof input?.instruction === 'string'
            ? input.instruction
            : '';
      return [size, text ? clipSummary(text, 22) : ''].filter(Boolean).join(' · ') || undefined;
    }
    case 'search_experiences': {
      const query = typeof input?.query === 'string' ? clipSummary(input.query, 20) : '';
      const count = Array.isArray(rawOutput) ? rawOutput.length : null;
      return [
        query ? '「' + query + '」' : '读取经验',
        count !== null ? '命中 ' + count + ' 条' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'save_experience': {
      const title = typeof input?.title === 'string' ? clipSummary(input.title, 22) : '';
      return title ? '「' + title + '」' : undefined;
    }
    case 'analyze_ota': {
      const scene = typeof input?.scene === 'string' ? (otaSceneLabels[input.scene] ?? '') : '';
      const platform =
        typeof input?.platform === 'string'
          ? (otaPlatforms[input.platform as keyof typeof otaPlatforms] ?? '')
          : '';
      return [scene, platform].filter(Boolean).join(' · ') || undefined;
    }
    case 'render_ota': {
      const format = typeof input?.format === 'string' ? input.format.toUpperCase() : '';
      return format ? '输出 ' + format + ' 长图' : '长图排版';
    }
    case 'update_profile':
    case 'update_preferences': {
      const mode = typeof input?.mode === 'string' ? (memoryModeLabels[input.mode] ?? '') : '';
      return mode ? mode + '记录' : undefined;
    }
    default:
      return undefined;
  }
}

export function summarizeStep(
  step: StepSummarySource,
  open: <T>(key: string, value: string) => T,
  sources: SearchSource[],
): { detail?: string; durationMs?: number } {
  const detail = stepDetail(step, open, sources);
  const terminal = ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(step.status);
  const durationMs = terminal
    ? Math.max(0, step.updatedAt.getTime() - step.createdAt.getTime())
    : undefined;
  return {
    ...(detail ? { detail } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}
