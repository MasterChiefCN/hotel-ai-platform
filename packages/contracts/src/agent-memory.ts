import { z } from 'zod';

export const hotelTypes = [
  '经济型',
  '快捷酒店',
  '商务酒店',
  '主题酒店',
  '情侣酒店',
  '酒店公寓',
  '客栈',
  '民宿',
  '青年旅舍',
  '农家乐',
  '家庭旅馆',
  '招待所',
  '度假酒店',
  '别墅',
  '露营地',
] as const;
// Existing encrypted profiles keep their original classification until the user changes it.
const legacyHotelTypes = ['精品酒店', '民宿/客栈', '公寓酒店', '其他'] as const;
const hotelTypeSchema = z.enum([...hotelTypes, ...legacyHotelTypes]);
export const hotelStarRatings = [
  '国家旅游局颁布五星级证书',
  '豪华型',
  '国家旅游局颁布四星级证书',
  '高档型',
  '国家旅游局颁布三星级证书',
  '舒适型',
  '经济型',
  '低档',
] as const;
export const audienceOptions = [
  '商务出差',
  '亲子家庭',
  '情侣出游',
  '周末度假',
  '团队客群',
  '暂不细分',
];
export const toneOptions = ['自然可信', '专业简洁', '温暖亲切', '轻松活泼'];
export const visualOptions = ['简洁明亮', '自然生活感', '克制高级', '温暖松弛'];
const text = (_legacyMax: number) => z.string().trim();
const regionText = (max: number) =>
  text(max).refine(
    (v) => !v || (/[\p{L}]/u.test(v) && !/[\r\n\0]/.test(v)),
    '请填写有效的地区名称',
  );
export const domesticRegion = (country: string) =>
  /^(中国|中国大陆|中华人民共和国|China|CN)$/i.test(country.trim());
const tags = (max: number, length = 40) =>
  z
    .array(text(length).min(1))
    .max(max, '最多选择或填写 ' + max + ' 项')
    .refine((v) => new Set(v).size === v.length, '请移除重复选项');

export const hotelProfileSchema = z
  .object({
    name: text(80),
    country: regionText(40),
    city: regionText(60),
    district: regionText(60),
    types: z
      .array(hotelTypeSchema)
      .max(hotelTypes.length + legacyHotelTypes.length)
      .refine((v) => new Set(v).size === v.length, '请移除重复选项')
      .optional(),
    type: z.union([hotelTypeSchema, z.literal('')]).optional(),
    customType: text(40).default(''),
    starRating: z.union([z.enum(hotelStarRatings), z.literal('')]).default(''),
    sellingPoints: tags(5, 100),
    audiences: tags(5),
    address: text(120),
    services: text(300),
    background: text(600),
    contact: text(120),
    goal: text(120),
  })
  .strict()
  .transform(({ type, types, ...profile }) => ({
    ...profile,
    types: types ?? (type ? [type] : []),
  }));
export const creativePreferencesSchema = z
  .object({
    tones: tags(3),
    visualStyles: tags(3),
    additional: tags(6, 180),
    brandColors: text(80),
    channels: tags(5, 20),
  })
  .strict();
export type HotelProfile = z.infer<typeof hotelProfileSchema>;
export type CreativePreferences = z.infer<typeof creativePreferencesSchema>;
export type AgentMemoryReadiness = 'NEEDS_SETUP' | 'DRAFT' | 'READY';
export const memoryFieldLabels = {
  name: '酒店名称',
  region: '所在地区',
  type: '酒店类型',
  sellingPoints: '已确认卖点',
  audiences: '主要客群',
  tones: '文案语气',
  visualStyles: '视觉偏好',
} as const;
export type MemoryRequiredField = keyof typeof memoryFieldLabels;
export const emptyHotelProfile = (): HotelProfile => ({
  name: '',
  country: '中国',
  city: '',
  district: '',
  types: [],
  customType: '',
  starRating: '',
  sellingPoints: [],
  audiences: [],
  address: '',
  services: '',
  background: '',
  contact: '',
  goal: '',
});
export const emptyCreativePreferences = (): CreativePreferences => ({
  tones: ['自然可信'],
  visualStyles: ['简洁明亮'],
  additional: [],
  brandColors: '',
  channels: [],
});
export function missingMemoryFields(
  p: HotelProfile | null,
  c: CreativePreferences,
): MemoryRequiredField[] {
  const missing: MemoryRequiredField[] = [];
  if (!p || p.name.trim().length < 2) missing.push('name');
  if (
    !p ||
    p.country.trim().length < 2 ||
    p.city.trim().length < 2 ||
    (domesticRegion(p.country) && p.district.trim().length < 2)
  )
    missing.push('region');
  if (!p?.types.length || (p.types.includes('其他') && p.customType.trim().length < 2))
    missing.push('type');
  if (!p?.sellingPoints.some((v) => v.trim())) missing.push('sellingPoints');
  if (!p?.audiences.some((v) => v.trim())) missing.push('audiences');
  if (!c.tones.some((v) => v.trim())) missing.push('tones');
  if (!c.visualStyles.some((v) => v.trim())) missing.push('visualStyles');
  return missing;
}
export function hotelProfileTypeLabel(p: HotelProfile): string {
  return p.types
    .map((v) => (v === '其他' ? p.customType : v))
    .filter(Boolean)
    .join('、');
}
export function hotelProfileFacts(p: HotelProfile): string {
  return [
    p.name && '酒店名称：' + p.name,
    [p.country, p.city, p.district].some(Boolean) &&
      '所在地区：' + [p.country, p.city, p.district].filter(Boolean).join(' / '),
    p.types.length && '酒店类型：' + hotelProfileTypeLabel(p),
    p.starRating && '星级档次：' + p.starRating,
    p.sellingPoints.length && '已确认卖点：' + p.sellingPoints.join('；'),
    p.audiences.length && '主要客群：' + p.audiences.join('、'),
    p.address && '详细地址与交通：' + p.address,
    p.services && '住宿与服务：' + p.services,
    p.background && '补充资料：' + p.background,
    p.contact && '对外联系：' + p.contact,
    p.goal && '经营目标：' + p.goal,
  ]
    .filter(Boolean)
    .join('\n');
}
export function creativePreferencesList(c: CreativePreferences): string[] {
  return [
    ...(c.tones.length ? ['文案语气：' + c.tones.join('、')] : []),
    ...(c.visualStyles.length ? ['视觉偏好：' + c.visualStyles.join('、')] : []),
    ...(c.brandColors ? ['品牌色：' + c.brandColors] : []),
    ...(c.channels.length ? ['常用平台：' + c.channels.join('、')] : []),
    ...c.additional,
  ];
}
export const structuredMemorySchema = z
  .object({
    hotelProfile: hotelProfileSchema,
    creativePreferences: creativePreferencesSchema,
  })
  .superRefine((v, ctx) => {
    if (v.hotelProfile.audiences.includes('暂不细分') && v.hotelProfile.audiences.length > 1)
      ctx.addIssue({
        code: 'custom',
        path: ['hotelProfile', 'audiences'],
        message: '暂不细分不能与其他客群同时选择',
      });
  });

export interface AgentMemoryDetails {
  schemaVersion: 2 | null;
  hotelProfile: HotelProfile | null;
  creativePreferences: CreativePreferences;
  readiness: AgentMemoryReadiness;
  missingFields: MemoryRequiredField[];
  legacyFacts: string;
  legacyPreferences: string[];
  updatedAt: string | null;
}
