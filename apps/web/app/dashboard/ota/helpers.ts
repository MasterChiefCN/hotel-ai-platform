import {
  listingMaterialIds,
  listingSections,
  otaScenes,
  type ListingForm,
  type OtaCatalog,
  type OtaForm,
  type OtaOutput,
  type OtaScene,
} from '../../../../../packages/contracts/src/ota';

export type OtaTab = 'home' | 'history' | OtaScene;

export const LISTING_STYLES: Record<ListingForm['style'], { name: string; desc: string }> = {
  business: { name: '商务风', desc: '稳重商务质感' },
  couple: { name: '情侣风', desc: '温柔浪漫暖调' },
  fashion: { name: '时尚风', desc: '极简美学画报' },
};

export const LISTING_SECTION_HINTS: Record<keyof typeof listingSections, string> = {
  accommodation: '房型亮点、床品与入住体验',
  dining: '早晚餐、特色美食与餐厅环境',
  leisure: '泳池、健身房与休闲娱乐配套',
  meetings: '宴会厅规格、设备与会务服务',
  family: '儿童乐园、亲子设施与家庭活动',
  features: '建筑美学、景观视野与独家亮点',
};

export const RENDER_ERRORS: Record<string, string> = {
  RENDER_ACCESS_EXPIRED: '订阅已过期或账号不可用，请恢复订阅后重新排版。',
  RENDER_TEXT_OVERFLOW: '文案超出版式范围，请精简文字后保存并重新排版。',
  RENDER_OUTPUT_TOO_LARGE: 'PNG成品超过20MB，请改用JPG或减少照片。',
  RENDER_MATERIAL_UNAVAILABLE: '源图已不可用或损坏，请重新选择照片。',
  RENDER_INVALID_INPUT: '排版资料不完整，请检查内容后重新保存。',
};

export const SCENE_META: Record<
  OtaScene,
  {
    short: string;
    badgeClass: string;
    tags: string;
    icon: 'document' | 'info' | 'grid';
    feeNote: string;
  }
> = {
  review: {
    short: '差评',
    badgeClass: 'is-blue',
    tags: '携程 · 美团 · 飞猪 · 抖音',
    icon: 'document',
    feeNote: '按实际用量计费',
  },
  incident: {
    short: '报备',
    badgeClass: 'is-amber',
    tags: '携程 · 美团',
    icon: 'info',
    feeNote: '按实际用量计费',
  },
  listing: {
    short: '长图',
    badgeClass: 'is-green',
    tags: '3 套版式 · 最多 22 图',
    icon: 'grid',
    feeNote: '可选AI优化 · 模板排版免费',
  },
};

export function emptyListing(): ListingForm {
  return {
    style: 'business',
    title: '',
    description: '',
    heroId: null,
    galleryIds: [],
    sections: [],
  };
}

export function blankForm(catalog: OtaCatalog, scene: OtaScene): OtaForm {
  const template = catalog.templates.find((t) => t.scene === scene);
  if (!template) throw new Error('此工具已停用');
  return {
    templateVersionId: template.versionId,
    platform: 'ctrip',
    context: '',
    materialIds: [],
    ...(scene === 'listing' ? { listing: emptyListing() } : {}),
  };
}

export function sanitizeListingForm(form: OtaForm): OtaForm {
  if (!form.listing) return form;
  const listing: ListingForm = {
    ...form.listing,
    sections: form.listing.sections.map((section) => ({
      ...section,
      highlights: section.highlights
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 3),
    })),
  };
  const validIds = new Set(listingMaterialIds(listing));
  return {
    ...form,
    listing,
    materialIds: form.materialIds.filter((id) => validIds.has(id)),
  };
}

export function listingPhotoSlots(form: ListingForm): { id: string; slotLabel: string }[] {
  const slots: { id: string; slotLabel: string }[] = [];
  const seen = new Set<string>();
  const push = (id: string | null | undefined, slotLabel: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    slots.push({ id, slotLabel });
  };
  push(form.heroId, '头图');
  form.galleryIds.forEach((id, index) => push(id, `概览 #${index + 1}`));
  form.sections.forEach((section) => {
    const label = listingSections[section.type];
    section.materialIds.forEach((id, index) => push(id, `${label} #${index + 1}`));
  });
  return slots;
}

export function outputFieldsFor(tab: OtaTab) {
  return [
    ['publicReply', '公开回复'],
    ['basis', '分析依据'],
    ['category', tab === 'review' ? '建议分类' : '平台分类'],
    ['appealContent', '申诉文案'],
    ['reportScript', '备案话术'],
    ['summary', '分析建议'],
  ] as const;
}

export function formatOutputTxt(
  output: OtaOutput | null | undefined,
  rawText: string,
  tab: OtaTab,
) {
  if (!output) return rawText;
  return outputFieldsFor(tab)
    .filter(([id]) => output[id])
    .map(([id, label]) => `${label}：${output[id]}`)
    .concat(
      output.appealStatus ? [`申诉建议：${output.appealStatus}`] : [],
      output.evidence.map((v) => `证据：${v}`),
      output.risks.map((v) => `风险：${v}`),
    )
    .join('\n\n');
}

export function splitPlaceholders(text: string): { text: string; isPlaceholder: boolean }[] {
  const parts: { text: string; isPlaceholder: boolean }[] = [];
  const pattern = /(\[[^\]\n]{1,40}\])/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      parts.push({ text: text.slice(cursor, index), isPlaceholder: false });
    }
    parts.push({ text: match[0], isPlaceholder: true });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), isPlaceholder: false });
  }
  return parts.length ? parts : [{ text, isPlaceholder: false }];
}

export function sceneNameOf(scene: OtaScene): string {
  return otaScenes.find((s) => s.id === scene)?.name ?? scene;
}
