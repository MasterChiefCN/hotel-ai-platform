import { z } from 'zod';
import { canUseAgentMemory, type AgentMemoryView } from '../../contracts/src/agent';
import { BillingError } from '../../billing/src/calendar';
import {
  hotelProfileSchema,
  creativePreferencesSchema,
  type MemoryRequiredField,
  type HotelProfile,
  type CreativePreferences,
} from '../../contracts/src/agent-memory';

export const storedProfileSchema = z
  .object({
    schemaVersion: z.literal(2),
    hotelProfile: hotelProfileSchema.nullable(),
    creativePreferences: creativePreferencesSchema,
    confirmed: z.boolean(),
    onboardingSkipped: z.boolean().optional(),
    legacyFacts: z.string(),
    legacyPreferences: z.array(z.string()),
  })
  .strict();
export class AgentProfileIncompleteError extends BillingError {
  readonly code = 'AGENT_PROFILE_INCOMPLETE';
  constructor(public readonly missingFields: MemoryRequiredField[]) {
    super(409, '请完成基础设置或点击「跳过」，再使用智能助手');
  }
}
export function requireAgentMemory(m: AgentMemoryView) {
  if (!canUseAgentMemory(m)) throw new AgentProfileIncompleteError(m.missingFields);
}
export function agentMemoryContext(m: AgentMemoryView) {
  const confirmed = m.readiness === 'READY';
  return {
    facts: confirmed ? m.facts : '',
    preferences: confirmed ? m.preferences : [],
    logoMaterialId: confirmed ? m.logoMaterialId : null,
    revision: m.revision,
    profileRevision: m.profileRevision,
  };
}
// Natural-language edits must change the structured source, never only its rendered projection.
export function editProfileText(p: HotelProfile, previous: string, next: string): HotelProfile {
  const copy = structuredClone(p);
  const targets: { key: keyof HotelProfile; index?: number }[] = [];
  for (const key of Object.keys(copy) as (keyof HotelProfile)[]) {
    const value = copy[key];
    if (Array.isArray(value))
      value.forEach((v, index) => {
        if (v.includes(previous)) targets.push({ key, index });
      });
    else if (value.includes(previous)) targets.push({ key });
  }
  if (targets.length !== 1)
    throw new BillingError(400, '无法唯一定位要修改的资料，请在酒店资料面板中编辑');
  const target = targets[0]!;
  const value = copy[target.key];
  if (typeof value === 'string' && value.split(previous).length === 2)
    Object.assign(copy, { [target.key]: value.replace(previous, next) });
  else if (
    Array.isArray(value) &&
    target.index !== undefined &&
    value[target.index]!.split(previous).length === 2
  )
    value[target.index] = value[target.index]!.replace(previous, next);
  else throw new BillingError(400, '原文多处重复，请在酒店资料面板中编辑');
  return copy;
}
export function editPreference(
  c: CreativePreferences,
  mode: string,
  quote: string,
  previous?: string,
) {
  const copy = structuredClone(c);
  if (mode === 'clear')
    return { ...copy, tones: [], visualStyles: [], additional: [], brandColors: '', channels: [] };
  const groups = [
    { prefix: '文案语气：', key: 'tones' },
    { prefix: '视觉偏好：', key: 'visualStyles' },
    { prefix: '常用平台：', key: 'channels' },
  ] as const;
  const group = groups.find((g) => previous === g.prefix + copy[g.key].join('、'));
  if (group) {
    copy[group.key] = mode === 'remove' ? [] : [quote];
  } else if (previous === '品牌色：' + copy.brandColors && copy.brandColors) {
    copy.brandColors = mode === 'remove' ? '' : quote;
  } else if (previous) {
    if (!copy.additional.includes(previous))
      throw new BillingError(400, '原偏好不存在，请重新读取资料');
    copy.additional =
      mode === 'remove'
        ? copy.additional.filter((v) => v !== previous)
        : copy.additional.map((v) => (v === previous ? quote : v));
  } else if (mode === 'replace') {
    return {
      ...copy,
      tones: [quote],
      visualStyles: [],
      additional: [],
      brandColors: '',
      channels: [],
    };
  } else copy.additional = [...new Set([...copy.additional, quote])];
  return copy;
}
