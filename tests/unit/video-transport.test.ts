import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { ARK_VIDEO_TASKS, OpenAiTransport } from '../../packages/providers/src/transport';

const { httpsRequest } = vi.hoisted(() => ({ httpsRequest: vi.fn() }));
vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '8.8.8.8', family: 4 }],
}));
vi.mock('node:https', () => ({ request: httpsRequest }));

function upstreamResponse(status: number, body: object) {
  httpsRequest.mockImplementationOnce((_options, respond) => {
    const response = Object.assign(new EventEmitter(), { statusCode: status, destroy: vi.fn() });
    return Object.assign(new EventEmitter(), {
      end() {
        respond(response);
        response.emit('data', Buffer.from(JSON.stringify(body)));
        response.emit('end');
      },
    });
  });
}

it('方舟视频提交明确被拒时只保留固定的原因码，其他请求维持 HTTP 错误', async () => {
  const transport = new OpenAiTransport();
  const channel = { baseUrl: 'https://api.example.com/v3', apiKey: 'fixture', timeoutMs: 1000 };
  const body = {
    error: {
      code: 'InputImageSensitiveContentDetected.PrivacyInformation',
      message: '上游私有输入',
    },
  };
  upstreamResponse(400, body);
  await expect(
    transport.json({ ...channel, endpoint: ARK_VIDEO_TASKS, body: {} }),
  ).rejects.toMatchObject({
    code: 'HTTP_400',
    videoCode: 'VIDEO_INPUT_IMAGE_PORTRAIT',
    message: 'HTTP_400',
  });
  upstreamResponse(400, body);
  await expect(
    transport.json({ ...channel, endpoint: 'images/generations', body: {} }),
  ).rejects.toMatchObject({ code: 'HTTP_400', videoCode: undefined });
  upstreamResponse(503, body);
  await expect(
    transport.json({ ...channel, endpoint: ARK_VIDEO_TASKS, body: {} }),
  ).rejects.toMatchObject({ code: 'HTTP_503', videoCode: undefined });
});
