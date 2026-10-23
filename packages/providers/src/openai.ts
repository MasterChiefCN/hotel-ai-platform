import { z } from 'zod';
import { OpenAiTransport, UpstreamError, type UpstreamRequest } from './transport';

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
    const result = z
      .object({
        choices: z.array(z.object({ message: z.object({ content: z.string().min(1) }) })).min(1),
      })
      .safeParse(
        await transport.json({
          ...config,
          endpoint: 'chat/completions',
          body: {
            model,
            messages: [{ role: 'user', content: 'Reply with OK.' }],
            max_tokens: 16,
            stream: false,
          },
        }),
      );
    if (!result.success) throw new UpstreamError('INVALID_RESPONSE');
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
