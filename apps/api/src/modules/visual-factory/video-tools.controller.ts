import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  Param,
  Patch,
  Post,
  Query,
  Req,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import type { VideoToolSettings } from '@prisma/client';
import { z } from 'zod';
import { creditAmountSchema } from '../../../../../packages/contracts/src/credit-schemas';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  videoToolIds,
  videoOptionsForTool,
  videoTools,
  type AdminVideoToolView,
  type VideoToolId,
  type VideoToolView,
} from '../../../../../packages/contracts/src/video-tools';
import { visualDisclaimerParts } from '../../../../../packages/contracts/src/visual-disclaimer';
import { visualDisclaimerMaxLength } from '../../../../../packages/contracts/src/visual-factory';
import { visualOptionsSchema } from '../../../../../packages/contracts/src/visual-option-schemas';
import { GenerationService } from '../generation/generation.service';
import { videoModelRoute } from '../../../../../packages/generation/src/video-models';
import { checkChars, generationPolicy } from '../../../../../packages/generation/src/limits';
import { defaultVideoToolPrompts, VideoTasks } from '../../../../../packages/generation/src/video';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  SecurityService,
  type AuthRequest,
} from '../identity/security.service';
import { parse, uuid } from '../validation';

const videoToolId = z.enum(videoToolIds);
const updateSettings = z.strictObject({
  revision: z.int().positive(),
  promptTemplate: z.string().trim().optional(),
  promptOptions: visualOptionsSchema.optional(),
  prices: z.strictObject({
    '5': creditAmountSchema.nullable().optional(),
    '10': creditAmountSchema.nullable(),
    '15': creditAmountSchema.nullable(),
  }),
  disclaimer: z.discriminatedUnion('enabled', [
    z.strictObject({ enabled: z.literal(false) }),
    z.strictObject({ enabled: z.literal(true), text: z.string().max(visualDisclaimerMaxLength) }),
  ]),
});

function priceView(
  row: Pick<VideoToolSettings, 'credits5' | 'credits10' | 'credits15'>,
  id: VideoToolId,
) {
  const prices: VideoToolView['prices'] = {};
  for (const duration of videoTools[id].durations) {
    const amount = row[`credits${duration}`];
    if (amount !== null) prices[duration] = creditsString(amount);
  }
  return prices;
}

function adminView(row: VideoToolSettings, id: VideoToolId): AdminVideoToolView {
  return {
    id,
    prices: priceView(row, id),
    revision: row.revision,
    promptTemplate: row.promptTemplate ?? defaultVideoToolPrompts[id],
    promptOptions: visualOptionsSchema.parse(row.promptOptions),
    ...(row.legacyPromptTemplate && { legacyPromptTemplate: row.legacyPromptTemplate }),
    disclaimer: { enabled: row.disclaimerEnabled, text: row.disclaimerText },
  };
}

@Injectable()
export class VideoToolsService {
  readonly tasks: VideoTasks;

  constructor(@Inject(GenerationService) private readonly generation: GenerationService) {
    this.tasks = new VideoTasks(generation.engine);
  }

  async list(): Promise<VideoToolView[]> {
    const db = this.generation.engine.db;
    const [tools, settings] = await Promise.all([
      db.videoToolSettings.findMany({
        select: {
          id: true,
          revision: true,
          credits5: true,
          credits10: true,
          credits15: true,
          disclaimerEnabled: true,
          disclaimerText: true,
          promptOptions: true,
        },
      }),
      db.platformSettings.findUniqueOrThrow({ where: { id: 'default' } }),
    ]);
    const model = await videoModelRoute(db, settings.videoModelId);
    return videoToolIds.map((id) => {
      const row = tools.find((item) => item.id === id);
      if (!row) throw new Error(`Missing video tool settings for ${id}`);
      return {
        id,
        prices: priceView(row, id),
        settingsRevision: row.revision,
        promptOptions: visualOptionsSchema
          .parse(row.promptOptions)
          .map(({ id, label }) => ({ id, label })),
        ...(row.disclaimerEnabled ? { disclaimer: row.disclaimerText } : {}),
        ...(model
          ? {
              options: videoOptionsForTool(id, model.profiles),
              modelRevision: settings.generationRevision,
            }
          : {}),
      };
    });
  }

  async adminList(): Promise<AdminVideoToolView[]> {
    const rows = await this.generation.engine.db.videoToolSettings.findMany();
    return videoToolIds.map((id) => {
      const row = rows.find((item) => item.id === id);
      if (!row) throw new Error(`Missing video tool settings for ${id}`);
      return adminView(row, id);
    });
  }

  async update(req: AuthRequest, id: VideoToolId, body: unknown): Promise<AdminVideoToolView> {
    const { revision, prices, disclaimer, promptTemplate, promptOptions } = parse(
      updateSettings,
      body,
    );
    if (
      promptTemplate?.includes('\0') ||
      promptOptions?.some(({ label, prompt }) => label.includes('\0') || prompt.includes('\0'))
    )
      throw new BadRequestException('请填写有效的卡片提示词');
    if ((id === 'prompt') !== (prices[5] !== undefined)) {
      throw new BadRequestException('积分档位与视频工具的时长不匹配');
    }
    if (disclaimer.enabled) {
      const plainText = visualDisclaimerParts(disclaimer.text)
        .map((part) => part.text)
        .join('');
      if (!plainText.trim() || plainText.includes('\0') || disclaimer.text.includes('\0')) {
        throw new BadRequestException('请填写有效的声明正文');
      }
    }
    const amount = (value: string | null | undefined) =>
      value == null ? null : parseCredits(value);
    const { engine } = this.generation;
    const { user, session } = req.identity;
    return engine.db.$transaction(async (tx) => {
      await engine.authorize(tx, user.id, session.id, true);
      if (promptTemplate || promptOptions?.length) {
        const { limits } = await generationPolicy(tx);
        if (promptTemplate) checkChars(promptTemplate, limits.templatePromptChars, '卡片提示词');
        for (const option of promptOptions ?? [])
          checkChars(option.prompt, limits.templatePromptChars, '可选要求提示词');
      }
      const changed = await tx.videoToolSettings.updateMany({
        where: { id, revision },
        data: {
          revision: { increment: 1 },
          ...(promptTemplate !== undefined ? { promptTemplate: promptTemplate || null } : {}),
          ...(promptOptions !== undefined && { promptOptions }),
          credits5: amount(prices[5]),
          credits10: amount(prices[10]),
          credits15: amount(prices[15]),
          disclaimerEnabled: disclaimer.enabled,
          ...(disclaimer.enabled ? { disclaimerText: disclaimer.text } : {}),
        },
      });
      if (!changed.count) throw new ConflictException('配置已更新，请刷新后重新编辑');
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'visual.video.settings',
          targetType: 'VideoToolSettings',
          targetId: id,
          detail: { revision, prices, disclaimerEnabled: disclaimer.enabled },
        },
      });
      return adminView(await tx.videoToolSettings.findUniqueOrThrow({ where: { id } }), id);
    });
  }
}

@Controller('visual-factory/video-tools')
@UseGuards(CsrfGuard, SessionGuard)
export class VideoToolsController {
  constructor(@Inject(VideoToolsService) private readonly videoTools: VideoToolsService) {}

  @Get() list() {
    return this.videoTools.list();
  }
}

@Controller('video-jobs')
@UseGuards(CsrfGuard, SessionGuard)
export class VideoJobsController {
  constructor(
    @Inject(VideoToolsService) private readonly videoTools: VideoToolsService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  @Post()
  @HttpCode(202)
  async create(@Req() req: AuthRequest, @Body() body: unknown) {
    const { user, session } = req.identity;
    await this.security.limit('generation-create', user.id, 60, 3600);
    return this.videoTools.tasks.create(user.id, session.id, body);
  }

  @Get() list(@Req() req: AuthRequest, @Query() query: unknown) {
    const { page } = parse(
      z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }),
      query,
    );
    return this.videoTools.tasks.list(req.identity.user.id, page);
  }

  @Delete(':id') removeHistory(@Req() req: AuthRequest, @Param('id') id: string) {
    const { user, session } = req.identity;
    return this.videoTools.tasks.removeHistory(user.id, session.id, uuid(id));
  }

  @Get(':id') view(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.videoTools.tasks.view(req.identity.user.id, uuid(id));
  }
}

@Controller('admin/visual-factory/video-tools')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminVideoToolsController {
  constructor(@Inject(VideoToolsService) private readonly videoTools: VideoToolsService) {}

  @Get() list() {
    return this.videoTools.adminList();
  }

  @Patch(':id') update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.videoTools.update(req, parse(videoToolId, id), body);
  }
}
