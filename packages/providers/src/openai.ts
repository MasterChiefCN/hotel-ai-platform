import { z } from 'zod';
import { OpenAiTransport, UpstreamError, type UpstreamRequest } from './transport';
import { chatChunkSchema, hasChatProgress } from './chat';
import { textStreamTimeouts } from './deadline';

const id = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (v) => !/\s/.test(v) && [...v].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127),
    '模型标识不能包含空白或控制字符',
  );
export const modelIdsSchema = z.array(id).max(5000);
export async function listModels(
  transport: OpenAiTransport,
  config: Omit<UpstreamRequest, 'endpoint' | 'body'>,
) {
  const result = z
    .object({ data: z.array(z.object({ id })).max(5000), has_more: z.literal(false).optional() })
    .safeParse(await transport.json({ ...config, endpoint: 'models' }));
  if (!result.success) throw new UpstreamError('INVALID_RESPONSE');
  return [...new Set(result.data.data.map((m) => m.id))].sort();
}
export async function testModel(
  transport: OpenAiTransport,
  config: Omit<UpstreamRequest, 'endpoint' | 'body'>,
  model: string,
  protocol: string,
) {
  if (protocol === 'chat_completions') {
    if (!transport.stream) throw new UpstreamError('STREAM_UNAVAILABLE');
    let done = false,
      finished = false,
      content = false;
    await transport.stream(
      {
        ...config,
        streamTimeouts: textStreamTimeouts(config.timeoutMs),
        endpoint: 'chat/completions',
        body: {
          model,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          stream: true,
          stream_options: { include_usage: true },
          store: false,
        },
      },
      (data) => {
        if (done) throw new UpstreamError('INVALID_RESPONSE');
        if (data === '[DONE]') {
          done = true;
          return;
        }
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch {
          throw new UpstreamError('INVALID_RESPONSE');
        }
        const result = chatChunkSchema.safeParse(json);
        if (!result.success) throw new UpstreamError('INVALID_RESPONSE');
        for (const choice of result.data.choices) {
          if ((choice.index ?? 0) !== 0) continue;
          content ||= Boolean(choice.delta.content?.trim());
          if (choice.finish_reason === 'length') throw new UpstreamError('OUTPUT_LIMIT_REACHED');
          finished ||= choice.finish_reason === 'stop';
        }
        return hasChatProgress(result.data);
      },
    );
    if (!done || !finished || !content) throw new UpstreamError('INVALID_RESPONSE');
  } else if (protocol === 'images_generations') {
    const image = z
      .object({ b64_json: z.string().min(4).optional(), url: z.url().optional() })
      .refine((v) => Boolean(v.b64_json || v.url?.startsWith('https://')));
    const result = z.object({ data: z.array(image).length(1) }).safeParse(
      await transport.json({
        ...config,
        endpoint: 'images/generations',
        body: {
          model,
          prompt: 'A plain blue square on a white background.',
          n: 1,
          size: '1024x1024',
          quality: 'low',
        },
      }),
    );
    if (!result.success) throw new UpstreamError('INVALID_RESPONSE');
    // 仅验证响应；不下载上游 URL、不持久化图片，不冒充 COS 素材链路。
  } else throw new UpstreamError('UNSUPPORTED_CAPABILITY');
}
