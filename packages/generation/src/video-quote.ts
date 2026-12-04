import { createHash } from 'node:crypto';
import { BillingError } from '../../billing/src/calendar';
import {
  textVideoOptions,
  videoOptionsForTool,
  videoToolIds,
  videoTools,
  type VideoDuration,
  type VideoRatio,
  type VideoSource,
  type VideoToolId,
} from '../../contracts/src/video-tools';
import type { ModelDatabase } from './settings';
import { videoModelRoute } from './video-models';

async function videoConfiguration(db: ModelDatabase) {
  const settings = await db.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
  return {
    modelRevision: settings.generationRevision,
    selected: await videoModelRoute(db, settings.videoModelId),
  };
}

export async function pricedVideoOptions(db: ModelDatabase) {
  const { selected } = await videoConfiguration(db);
  if (!selected) return [];
  const rows = await db.videoToolSettings.findMany();
  return [
    ...videoToolIds.map((tool) => ({
      tool,
      source: 'image' as const,
      options: videoOptionsForTool(tool, selected.profiles),
    })),
    {
      tool: 'prompt' as const,
      source: 'text' as const,
      options: textVideoOptions(selected.profiles),
    },
  ]
    .map(({ tool, source, options }) => {
      const row = rows.find((item) => item.id === tool);
      return {
        tool,
        source,
        options: options.filter(({ duration }) => row?.[`credits${duration}`] != null),
      };
    })
    .filter(({ options }) => options.length);
}

export async function resolveVideoQuote(
  db: ModelDatabase,
  input: {
    tool: VideoToolId;
    source?: VideoSource;
    duration?: VideoDuration;
    ratio?: VideoRatio;
    materialIds: string[];
    modelRevision?: number;
  },
) {
  const { selected, modelRevision } = await videoConfiguration(db);
  if (input.modelRevision !== undefined && input.modelRevision !== modelRevision)
    throw new BillingError(409, '模型设置已有更新，请刷新后重新选择');
  if (!selected) throw new BillingError(409, '当前全平台视频模型不可用');
  const row = await db.videoToolSettings.findUniqueOrThrow({ where: { id: input.tool } });
  const { length: count } = input.materialIds;
  const isText = input.source === 'text';
  if (isText && (input.tool !== 'prompt' || count))
    throw new BillingError(400, '文生视频仅使用提示词');
  if (!isText && !count) throw new BillingError(400, '请添加至少一张参考图');
  const options = isText
    ? textVideoOptions(selected.profiles)
    : videoOptionsForTool(input.tool, selected.profiles);
  const matching = options.filter(
    ({ duration, ratio, maxImages }) =>
      (!input.duration || input.duration === duration) &&
      (!input.ratio || input.ratio === ratio) &&
      count <= maxImages &&
      (input.tool !== 'highlights' || count === maxImages),
  );
  if (!matching.length)
    throw new BillingError(
      400,
      isText ? '当前模型不支持所选文生视频规格' : '参考图数量、时长或画幅不符合当前图生视频规格',
    );
  const priced = matching.filter(({ duration }) => row[`credits${duration}`] !== null);
  const option =
    priced.find(
      ({ duration, ratio }) =>
        duration === videoTools[input.tool].defaultDuration && ratio === '16:9',
    ) ??
    priced.find(({ ratio }) => ratio === '16:9') ??
    priced[0];
  if (!option) throw new BillingError(409, '视频档位待定价');
  const { duration, ratio } = option;
  const profile = isText
    ? selected.profiles.find(
        (item) => item.mode === 'text' && item.duration === duration && item.ratio === ratio,
      )
    : (selected.profiles.find(
        (item) =>
          item.duration === duration &&
          item.ratio === ratio &&
          item.mode === 'first_frame' &&
          count === 1,
      ) ??
      selected.profiles.find(
        (item) =>
          item.duration === duration &&
          item.ratio === ratio &&
          item.mode === 'reference' &&
          item.maxImages >= count,
      ));
  if (!profile) throw new BillingError(409, '当前模型没有匹配的视频规格');
  const { providerModel } = selected.route;
  const token = createHash('sha256')
    .update(
      JSON.stringify([
        modelRevision,
        selected.model.id,
        selected.route.id,
        providerModel.id,
        providerModel.provider.configurationVersion,
        providerModel.protocol,
        profile,
        row.revision,
      ]),
    )
    .digest('hex');
  return {
    selected,
    modelRevision,
    duration,
    ratio,
    profile,
    token,
    credits: row[`credits${duration}`]!,
    promptTemplate: row.promptTemplate,
    disclaimer: row.disclaimerEnabled ? row.disclaimerText : undefined,
  };
}
