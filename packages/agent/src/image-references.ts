import type { AgentPlatform } from './service';
import { fail } from './service';

export const omitsHotelLogo = (message: string) =>
  /(?:不(?:要|用|需要|添加|加|放|显示|使用)|去掉|移除|删除|取消|无需|无).{0,5}(?:logo|标志|标识|商标)/i.test(
    message,
  );

export async function imageReferences(
  p: AgentPlatform,
  userId: string,
  modelId: string,
  selected: string[],
  logoId: string | null,
  useLogo: boolean,
  baseId?: string,
) {
  const model = (await p.engine.models()).find(
    (m) => m.id === modelId && m.kind === 'image-generation',
  );
  if (!model) fail('图片模型不可用', 409);
  const logo = useLogo ? logoId : null;
  if (logo && !(await p.db.material.findFirst({ where: { id: logo, userId, state: 'READY' } })))
    fail('酒店 Logo 已删除或不可用，请更换或移除后再生成品牌图片', 409);
  const materialIds = [
    ...new Set([
      ...(baseId ? [baseId] : []),
      ...selected.filter((id) => id !== logoId && id !== baseId),
      ...(logo ? [logo] : []),
    ]),
  ];
  if (materialIds.length > model.maxReferenceImages)
    fail(
      `此图片模型最多支持 ${model.maxReferenceImages} 张参考图；Logo、基准图各占一张，请减少参考图`,
      400,
    );
  const referenceGuidance = [
    baseId ? '第1张参考图是当前选中的基准图片，按本轮要求修改。' : '',
    logo
      ? `第${materialIds.indexOf(logo) + 1}张参考图是酒店真实 Logo，仅作为品牌标志使用，不作为场景。保留其原有文字、图形、比例及颜色，按用户要求融入画面，不另造标志。其余参考图用于场景与内容。`
      : '本次不提供酒店 Logo。不得凭酒店名称或历史内容自行编造品牌标志；用户要求去掉标志时也移除基准图中的标志。',
  ]
    .filter(Boolean)
    .join('\n');
  return { materialIds, referenceGuidance };
}
