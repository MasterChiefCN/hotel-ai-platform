import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import sharp from 'sharp';
import { BillingError } from '../../billing/src/calendar';
import {
  expireCredits,
  lockAccount,
  requireActiveSubscription,
  spendableGrants,
} from '../../billing/src/credits';
import { requireVideoEntitlement } from '../../billing/src/plan-features';
import { creditsString, parseCredits } from '../../contracts/src/credits';
import {
  videoCreditRatesSchema,
  videoProfileSchema,
  videoTaskSchema,
  videoTaskParametersSchema,
} from '../../contracts/src/video-schemas';
import {
  isVideoProtocol,
  videoProtocols,
  videoShotCount,
  type VideoTaskPage,
  type VideoTaskView,
  type VideoToolId,
} from '../../contracts/src/video-tools';
import { decryptSecret, encryptSecret } from '../../security/src';
import { queryVideo, submitVideo } from '../../providers/src/video';
import { UpstreamError } from '../../providers/src/transport';
import type { GenerationEngine } from './engine';
import { resolveVideoQuote } from './video-quote';

const PURPOSE = 'visual-video';
const POLL_DELAY = 10_000;
const ACTION_LEASE = 10 * 60_000;
const TASK_TIMEOUT = 45 * 60_000;
const encryptedSchema = z.object({
  sessionId: z.uuid(),
  prompt: z.string().min(1),
  upstreamId: z.string().min(1),
  profile: videoProfileSchema,
  protocol: z.enum(videoProtocols),
  channel: z.object({
    providerId: z.uuid(),
    baseUrl: z.string(),
    timeoutMs: z.int().positive(),
  }),
});
const jobsInclude = {
  request: { include: { attempts: { orderBy: { sequence: 'asc' }, take: 1 } } },
} satisfies Prisma.GenerationJobInclude;
type ClaimedJob = {
  job: Prisma.GenerationJobGetPayload<{ include: typeof jobsInclude }>;
  at: Date;
  first: boolean;
};
type Outcome = Parameters<GenerationEngine['finishVideo']>[2];
type VideoInput = z.infer<typeof videoTaskSchema>;
type VideoExtension = {
  validate(tx: Prisma.TransactionClient, quoteToken: string): Promise<void>;
  attach(tx: Prisma.TransactionClient, requestId: string): Promise<void>;
};

export const defaultVideoToolPrompts: Readonly<Record<VideoToolId, string>> = {
  prompt: '',
  room: '以酒店实景照片为准，保留客房布局和现有设施。',
  highlights: '以酒店实景照片为准，保留空间布局、设施、窗景和建筑主体。',
};

export function videoPromptDirection(
  input: Pick<VideoInput, 'tool' | 'duration' | 'prompt' | 'materialIds'>,
) {
  if (input.tool === 'prompt') {
    if (!input.prompt) throw new BillingError(400, '请填写提示词');
    return input.prompt;
  }
  if (input.tool === 'room') {
    return `制作酒店房型展示，安排 ${videoShotCount(input.duration)} 个不同取景分镜。`;
  }
  return `制作酒店列表亮点视频，依次展示图 1 至图 ${input.materialIds.length}，每张图片对应一个镜头，避免跳过或调整顺序。`;
}

function errorCode(error: unknown) {
  return error instanceof UpstreamError
    ? error.code
    : error instanceof BillingError && error.status === 502
      ? 'INVALID_VIDEO_RESULT'
      : 'VIDEO_EXECUTION_ERROR';
}

export class VideoTasks {
  constructor(private readonly engine: GenerationEngine) {}

  async create(
    userId: string,
    sessionId: string,
    raw: unknown,
    extension?: VideoExtension,
  ): Promise<VideoTaskView> {
    const result = videoTaskSchema.safeParse(raw);
    if (!result.success)
      throw new BillingError(
        400,
        result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；'),
      );
    const input = result.data;
    const direction = videoPromptDirection(input);
    const { idempotencyKey, ...payload } = input;
    const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const id = await this.engine.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      const creditEpoch = await lockAccount(tx, userId);
      const existing = await tx.aiRequest.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
      });
      if (existing) {
        if (existing.purpose !== PURPOSE || existing.payloadHash !== payloadHash)
          throw new BillingError(409, '此提交标识已用于其他生成参数');
        if (extension) throw new BillingError(409, '视频任务已提交，请查看原请求');
        return existing.id;
      }
      const now = new Date();
      const period = await requireActiveSubscription(tx, userId, now);
      requireVideoEntitlement(period.entitlements);
      const active = await tx.aiRequest.count({
        where: { userId, status: { in: ['PENDING', 'RUNNING'] } },
      });
      if (active >= 3) throw new BillingError(429, '最多同时处理三个生成请求');
      const {
        selected,
        profile,
        credits: price,
        token,
        promptTemplate,
        selectedPrompts,
      } = await resolveVideoQuote(tx, input);
      if (price !== parseCredits(input.expectedCredits))
        throw new BillingError(409, '积分价格已更新，请刷新后重新提交');
      await extension?.validate(tx, token);
      if (price > 0n) {
        await expireCredits(tx, userId, now);
        if (!(await spendableGrants(tx, userId, creditEpoch, now)).length)
          throw new BillingError(402, '可用积分不足');
      }
      const upstream = selected.route.providerModel;
      if (!isVideoProtocol(upstream.protocol)) throw new BillingError(409, '视频模型协议不可用');
      const key = this.engine.env.CHANNEL_ENCRYPTION_KEY;
      const channel = {
        providerId: upstream.providerId,
        baseUrl: upstream.provider.baseUrl,
        timeoutMs: upstream.provider.timeoutMs,
      };
      const requestId = randomUUID();
      const parameters = {
        tool: input.tool,
        duration: input.duration,
        ratio: input.ratio,
        ...(input.source === 'text' && { source: input.source }),
      };
      const prompt = [
        promptTemplate ?? defaultVideoToolPrompts[input.tool],
        direction,
        ...selectedPrompts,
      ]
        .filter(Boolean)
        .join('\n\n');
      const encryptedInput = encryptSecret(
        JSON.stringify({
          sessionId,
          prompt,
          upstreamId: upstream.upstreamId,
          profile,
          protocol: upstream.protocol,
          channel,
        }),
        key,
        `video:${requestId}:input:v1`,
      );
      await tx.aiRequest.create({
        data: {
          id: requestId,
          userId,
          platformModelId: selected.model.id,
          creditEpoch,
          payloadHash,
          idempotencyKey,
          encryptedInput,
          purpose: PURPOSE,
          creditRates: {
            schemaVersion: 1,
            kind: 'video-generation',
            creditsPerVideo: creditsString(price),
          },
        },
      });
      await this.engine.materials.bind(tx, userId, requestId, input.materialIds);
      await this.engine.materials.reserveGeneration(tx, userId, requestId, true);
      await tx.aiAttempt.create({
        data: {
          userId,
          requestId,
          providerModelId: upstream.id,
          sequence: 1,
          routeSnapshot: {
            routeId: selected.route.id,
            providerId: upstream.providerId,
            upstreamId: upstream.upstreamId,
            protocol: upstream.protocol,
            profile,
          },
        },
      });
      await tx.generationJob.create({
        data: {
          userId,
          requestId,
          queueJobId: requestId,
          parameters,
          videoPhase: 'queued',
          videoCredential: upstream.provider.encryptedApiKey,
          nextVideoActionAt: now,
        },
      });
      await extension?.attach(tx, requestId);
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'generation.video-created',
          targetType: 'AiRequest',
          targetId: requestId,
          detail: { ...parameters, modelId: selected.model.id },
        },
      });
      return requestId;
    });
    return this.view(userId, id);
  }

  async view(userId: string, id: string): Promise<VideoTaskView> {
    const job = await this.engine.db.generationJob.findFirst({
      where: { userId, requestId: id, request: { purpose: PURPOSE } },
      include: { assets: { take: 1 }, request: { include: { reservation: true } } },
    });
    if (!job) throw new BillingError(404, '视频任务不存在');
    const asset = job.assets[0];
    const available =
      asset &&
      (await this.engine.db.material.findFirst({
        where: { id: asset.id, userId, state: 'READY' },
        select: { id: true },
      }));
    const status =
      job.status === 'UNKNOWN'
        ? 'FAILED'
        : job.status === 'RUNNING' && job.videoPhase === 'saving'
          ? 'SAVING'
          : job.status;
    return {
      id,
      ...videoTaskParametersSchema.parse(job.parameters),
      status,
      ...(status === 'RUNNING' && job.videoPhase === 'checking' && { checking: true }),
      errorCode: job.request.errorCode,
      createdAt: job.createdAt.toISOString(),
      charged: creditsString(job.request.reservation?.settled ?? 0n),
      materialId: available?.id ?? null,
    };
  }

  async list(userId: string, page: number): Promise<VideoTaskPage> {
    const where = { userId, request: { purpose: PURPOSE, visualHistoryDeletedAt: null } };
    const [jobs, total] = await Promise.all([
      this.engine.db.generationJob.findMany({
        where,
        select: { requestId: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 10,
        take: 10,
      }),
      this.engine.db.generationJob.count({ where }),
    ]);
    return {
      items: await Promise.all(jobs.map(({ requestId }) => this.view(userId, requestId))),
      total,
    };
  }

  async removeHistory(userId: string, sessionId: string, id: string) {
    await this.engine.db.$transaction(async (tx) => {
      await this.engine.authorize(tx, userId, sessionId);
      await lockAccount(tx, userId);
      const request = await tx.aiRequest.findFirst({
        where: { id, userId, purpose: PURPOSE },
        select: { visualHistoryDeletedAt: true },
      });
      if (!request) throw new BillingError(404, '视频任务不存在');
      if (request.visualHistoryDeletedAt) return;
      await tx.aiRequest.update({ where: { id }, data: { visualHistoryDeletedAt: new Date() } });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'visual.video.history-deleted',
          targetType: 'AiRequest',
          targetId: id,
          detail: {},
        },
      });
    });
    return { message: '创作记录已删除' };
  }

  async dispatch(enqueue: (id: string, due: Date) => Promise<unknown>) {
    const tasks = await this.engine.db.generationJob.findMany({
      where: { nextVideoActionAt: { lte: new Date() }, status: { in: ['PENDING', 'RUNNING'] } },
      select: { requestId: true, nextVideoActionAt: true },
      orderBy: { nextVideoActionAt: 'asc' },
      take: 60,
    });
    for (const task of tasks) await enqueue(task.requestId, task.nextVideoActionAt!);
  }

  private async claim(id: string, expected: Date): Promise<ClaimedJob | null> {
    const at = new Date(Date.now() + ACTION_LEASE);
    return this.engine.db.$transaction(async (tx) => {
      const job = await tx.generationJob.findUnique({
        where: { requestId: id },
        include: jobsInclude,
      });
      if (
        !job?.nextVideoActionAt ||
        job.nextVideoActionAt.getTime() !== expected.getTime() ||
        expected > new Date() ||
        job.request.purpose !== PURPOSE ||
        !['PENDING', 'RUNNING'].includes(job.status)
      )
        return null;
      const advanced = await tx.generationJob.updateMany({
        where: { id: job.id, nextVideoActionAt: expected },
        data: { nextVideoActionAt: at, status: 'RUNNING' },
      });
      if (!advanced.count) return null;
      const first = job.status === 'PENDING';
      if (first) {
        await tx.aiRequest.update({ where: { id }, data: { status: 'RUNNING' } });
        await tx.aiAttempt.updateMany({ where: { requestId: id }, data: { status: 'RUNNING' } });
      }
      return { job, at, first };
    });
  }

  async process(id: string, expected: Date) {
    const claim = await this.claim(id, expected);
    if (!claim) return;
    let outcome: Outcome | undefined;
    try {
      outcome = await this.advance(claim);
    } catch (error) {
      const code = errorCode(error);
      const canPoll = Boolean(claim.job.request.attempts[0]?.upstreamRequestId);
      if (
        canPoll &&
        /^(NETWORK_ERROR|TIMEOUT|HTTP_429|HTTP_5\d\d)$/.test(code) &&
        Date.now() < claim.job.createdAt.getTime() + TASK_TIMEOUT
      ) {
        await this.schedule(claim, 'saving');
        return;
      }
      const unconfirmed =
        claim.first &&
        /^(NETWORK_ERROR|TIMEOUT|HTTP_408|HTTP_5\d\d|INVALID_VIDEO_RESPONSE|INVALID_RESPONSE|RESPONSE_TOO_LARGE)$/.test(
          code,
        );
      let failureCode = error instanceof UpstreamError ? (error.videoCode ?? code) : code;
      if (unconfirmed) failureCode = 'VIDEO_SUBMISSION_UNCONFIRMED';
      else if (
        claim.first &&
        /^(?:HTTP_4\d\d|VIDEO_EXECUTION_ERROR)$/.test(failureCode) &&
        !['HTTP_401', 'HTTP_403', 'HTTP_429'].includes(failureCode)
      )
        failureCode = 'VIDEO_SUBMISSION_FAILED';
      outcome = {
        status: 'FAILED',
        code: failureCode,
        providerOutcomeUnknown: unconfirmed,
      };
    }
    if (outcome) await this.engine.finishVideo(id, claim.at, outcome);
  }

  private schedule(claim: ClaimedJob, videoPhase: 'saving' | 'submitted' | 'checking') {
    return this.engine.db.generationJob.updateMany({
      where: { id: claim.job.id, nextVideoActionAt: claim.at },
      data: { videoPhase, nextVideoActionAt: new Date(Date.now() + POLL_DELAY) },
    });
  }

  private async advance(claim: ClaimedJob): Promise<Outcome | undefined> {
    const { job, at, first } = claim;
    const { request, requestId: id, userId } = job;
    const attempt = request.attempts[0];
    if (!attempt || !request.encryptedInput || !job.videoCredential)
      return { status: 'FAILED', code: 'VIDEO_CONFIGURATION_ERROR' };
    const data = encryptedSchema.parse(
      JSON.parse(
        decryptSecret(
          request.encryptedInput,
          this.engine.env.CHANNEL_ENCRYPTION_KEY,
          `video:${id}:input:v1`,
        ),
      ),
    );
    const { protocol, profile, upstreamId, sessionId, prompt } = data;
    const { providerId, ...channelOptions } = data.channel;
    const channel = {
      ...channelOptions,
      apiKey: decryptSecret(
        job.videoCredential,
        this.engine.env.CHANNEL_ENCRYPTION_KEY,
        `provider:${providerId}:api-key:v1`,
      ),
    };
    const { creditsPerVideo } = videoCreditRatesSchema.parse(request.creditRates);
    const actual = parseCredits(creditsPerVideo);
    const parameters = videoTaskParametersSchema.parse(job.parameters);
    if (!first && job.videoPhase === 'saving') {
      const output = await this.engine.materials.recoverGeneration(userId, id).catch(() => null);
      if (output)
        return {
          status: 'SUCCEEDED',
          actual,
          videoDuration: parameters.duration,
          materialId: output.id,
          asset: output.asset,
        };
      const registered = await this.engine.db.storageReservation.findUnique({
        where: { requestId: id },
      });
      if (registered?.materialId) return { status: 'FAILED', code: 'VIDEO_STORAGE_ERROR' };
    }
    if (Date.now() >= job.createdAt.getTime() + TASK_TIMEOUT)
      return {
        status: 'FAILED',
        code:
          job.videoPhase === 'checking'
            ? 'VIDEO_STATUS_UNAVAILABLE'
            : job.videoPhase === 'saving'
              ? 'VIDEO_STORAGE_ERROR'
              : 'VIDEO_TASK_TIMEOUT',
        providerOutcomeUnknown: !first,
      };
    if (first) {
      const refs = await this.engine.db.requestMaterial.findMany({
        where: { requestId: id, userId },
        orderBy: { position: 'asc' },
        select: { materialId: true },
      });
      await this.engine.materials.prepareReferences(
        userId,
        sessionId,
        refs.map((ref) => ref.materialId),
      );
      const inputImages = await this.engine.materials.inputs(id, userId, 'multipart');
      const images: string[] = [];
      for (const image of inputImages) {
        if (!image.bytes) throw new BillingError(400, '参考图片不可用');
        const jpeg = await sharp(image.bytes)
          .rotate()
          .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 86 })
          .toBuffer();
        images.push(`data:image/jpeg;base64,${jpeg.toString('base64')}`);
      }
      await this.engine.db.$transaction(async (tx) => {
        await this.engine.authorize(tx, userId, sessionId);
        await lockAccount(tx, userId);
        await this.engine.assertAgentRequestActive(tx, userId, id);
        await requireActiveSubscription(tx, userId);
        if (
          actual > 0n &&
          !(await spendableGrants(tx, userId, request.creditEpoch, request.createdAt, new Date()))
            .length
        )
          throw new BillingError(402, '可用积分不足');
      });
      const remoteId = await submitVideo(this.engine.transport, channel, protocol, {
        model: upstreamId,
        profile,
        prompt,
        images,
      });
      try {
        await this.engine.db.$transaction(async (tx) => {
          const updated = await tx.generationJob.updateMany({
            where: { id: job.id, nextVideoActionAt: at },
            data: { videoPhase: 'submitted', nextVideoActionAt: new Date(Date.now() + POLL_DELAY) },
          });
          if (updated.count)
            await tx.aiAttempt.update({
              where: { id: attempt.id },
              data: { upstreamRequestId: remoteId },
            });
        });
      } catch {
        return {
          status: 'FAILED',
          code: 'VIDEO_SUBMISSION_UNCONFIRMED',
          providerOutcomeUnknown: true,
        };
      }
      return;
    }
    if (!attempt.upstreamRequestId)
      return {
        status: 'FAILED',
        code: 'VIDEO_SUBMISSION_UNCONFIRMED',
        providerOutcomeUnknown: true,
      };
    let remote: Awaited<ReturnType<typeof queryVideo>>;
    try {
      remote = await queryVideo(
        this.engine.transport,
        channel,
        protocol,
        attempt.upstreamRequestId,
      );
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      if (
        !/^(NETWORK_ERROR|TIMEOUT|HTTP_408|HTTP_429|HTTP_5\d\d|INVALID_VIDEO_RESPONSE|INVALID_RESPONSE|RESPONSE_TOO_LARGE)$/.test(
          error.code,
        )
      ) {
        return { status: 'FAILED', code: 'VIDEO_STATUS_UNAVAILABLE', providerOutcomeUnknown: true };
      }
      await this.schedule(claim, job.videoPhase === 'saving' ? 'saving' : 'checking');
      return;
    }
    if (remote.state === 'running') {
      await this.schedule(claim, 'submitted');
      return;
    }
    if (remote.state === 'failed') return { status: 'FAILED', code: remote.code };
    const changed = await this.engine.db.generationJob.updateMany({
      where: { id: job.id, nextVideoActionAt: at },
      data: { videoPhase: 'saving' },
    });
    if (!changed.count) return;
    let output;
    try {
      if (!this.engine.transport.download) throw new UpstreamError('VIDEO_DOWNLOAD_UNAVAILABLE');
      const bytes = await this.engine.transport.download(remote.url, channel.timeoutMs, true);
      output = await this.engine.materials.stageGeneration(userId, id, bytes, at);
    } catch (error) {
      const code = errorCode(error);
      if (/^(NETWORK_ERROR|TIMEOUT|HTTP_429|HTTP_5\d\d)$/.test(code)) throw error;
      return {
        status: 'FAILED',
        code: ['INVALID_VIDEO_RESULT', 'VIDEO_DOWNLOAD_UNAVAILABLE'].includes(code)
          ? code
          : 'VIDEO_STORAGE_ERROR',
      };
    }
    return {
      status: 'SUCCEEDED',
      actual,
      videoDuration: parameters.duration,
      materialId: output.id,
      asset: output.asset,
    };
  }
}
