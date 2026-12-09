import { z } from 'zod';
import type { VideoProfile, VideoProtocol } from '../../contracts/src/video-tools';
import { arkVideoErrorCode } from './ark-video-errors';
import {
  ARK_VIDEO_TASKS,
  DASH_SCOPE_VIDEO_SUBMIT,
  UpstreamError,
  type OpenAiTransport,
  type UpstreamRequest,
} from './transport';

export type VideoChannel = Pick<UpstreamRequest, 'baseUrl' | 'apiKey' | 'timeoutMs'>;
type VideoSubmission = {
  model: string;
  profile: VideoProfile;
  prompt: string;
  images: string[];
};
export type VideoProviderStatus =
  { state: 'running' } | { state: 'failed'; code: string } | { state: 'succeeded'; url: string };

const taskId = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const arkTask = z.object({ id: taskId });
const wanTask = z.object({ output: z.object({ task_id: taskId }) });
function response<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UpstreamError('INVALID_VIDEO_RESPONSE');
  return parsed.data;
}

export async function submitVideo(
  transport: OpenAiTransport,
  channel: VideoChannel,
  protocol: VideoProtocol,
  input: VideoSubmission,
) {
  const { model, prompt, profile, images } = input;
  const role = profile.mode === 'first_frame' ? 'first_frame' : 'reference_image';
  if (protocol === 'ark_video') {
    const result = await transport.json({
      ...channel,
      endpoint: ARK_VIDEO_TASKS,
      body: {
        model,
        content: [
          { type: 'text', text: prompt },
          ...images.map((url) => ({ type: 'image_url', role, image_url: { url } })),
        ],
        duration: profile.duration,
        ratio: profile.ratio,
      },
    });
    return response(arkTask, result).id;
  }
  const result = await transport.json({
    ...channel,
    endpoint: DASH_SCOPE_VIDEO_SUBMIT,
    body: {
      model,
      input: {
        prompt,
        ...(images.length && { media: images.map((url) => ({ type: role, url })) }),
      },
      parameters: { duration: profile.duration, ratio: profile.ratio, resolution: '720P' },
    },
  });
  return response(wanTask, result).output.task_id;
}

export async function queryVideo(
  transport: OpenAiTransport,
  channel: VideoChannel,
  protocol: VideoProtocol,
  id: string,
): Promise<VideoProviderStatus> {
  const safeId = response(taskId, id);
  if (protocol === 'ark_video') {
    const payload = response(
      arkTask.extend({
        status: z.string(),
        content: z.object({ video_url: z.string().optional() }).nullish(),
        error: z.unknown().optional(),
      }),
      await transport.json({ ...channel, endpoint: `${ARK_VIDEO_TASKS}/${safeId}` }),
    );
    if (payload.id !== safeId) throw new UpstreamError('INVALID_VIDEO_RESPONSE');
    const status = payload.status.toLowerCase();
    return state(
      status,
      payload.content?.video_url,
      status === 'failed' ? arkVideoErrorCode(payload.error) : undefined,
    );
  }
  const { output } = response(
    z.object({
      output: wanTask.shape.output.extend({
        task_status: z.string(),
        video_url: z.string().optional(),
      }),
    }),
    await transport.json({ ...channel, endpoint: `tasks/${safeId}` }),
  );
  if (output.task_id !== safeId) throw new UpstreamError('INVALID_VIDEO_RESPONSE');
  return state(output.task_status.toLowerCase(), output.video_url);
}

function state(status: string, url?: string, code?: string): VideoProviderStatus {
  switch (status) {
    case 'pending':
    case 'queued':
    case 'running':
      return { state: 'running' };
    case 'failed':
      return { state: 'failed', code: code ?? 'PROVIDER_VIDEO_FAILED' };
    case 'canceled':
    case 'cancelled':
      return { state: 'failed', code: 'VIDEO_TASK_CANCELLED' };
    case 'expired':
      return { state: 'failed', code: 'VIDEO_TASK_TIMEOUT' };
    case 'succeeded':
      if (url && url.length <= 8192) return { state: 'succeeded', url };
  }
  throw new UpstreamError('INVALID_VIDEO_RESPONSE');
}
