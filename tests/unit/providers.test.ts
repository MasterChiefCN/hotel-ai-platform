import { describe, expect, it } from 'vitest';
import {
  isPublicAddress,
  normalizeBaseUrl,
  OpenAiTransport,
  UpstreamError,
} from '../../packages/providers/src/transport';
import { listModels, testModel } from '../../packages/providers/src/openai';

describe('渠道协议与出站边界', () => {
  it('公网 HTTPS 与完整 API 前缀归一化，拒绝危险 URL', () => {
    expect(normalizeBaseUrl('https://API.example.com/')).toBe('https://api.example.com/v1');
    expect(normalizeBaseUrl('https://api.example.com/gateway/v1/')).toBe(
      'https://api.example.com/gateway/v1',
    );
    for (const url of [
      'http://api.example.com',
      'https://localhost',
      'https://x.internal',
      'https://user:secret@api.example.com',
      'https://api.example.com?api_key=secret',
      'https://api.example.com/#x',
      'https://127.1',
      'https://0x7f000001',
      'https://[::1]',
      'https://[::ffff:127.0.0.1]',
      'https://169.254.169.254',
      'https://10.0.0.1',
    ])
      expect(() => normalizeBaseUrl(url)).toThrow('UNSAFE_URL');
  });
  it('IPv4 与 IPv6 拒绝私网、保留、组播、映射和过渡地址', () => {
    for (const address of [
      '0.0.0.0',
      '10.1.2.3',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.31.255.255',
      '192.168.1.1',
      '192.0.2.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      '::ffff:8.8.8.8',
      '2002:0808:0808::',
      '2001:db8::1',
    ])
      expect(isPublicAddress(address)).toBe(false);
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2001:4860:4860::8888'])
      expect(isPublicAddress(address)).toBe(true);
  });
  it('模型列表去重；无效或不完整分页不冒充完整目录', async () => {
    const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', timeoutMs: 1000 };
    const transport = (data: unknown): OpenAiTransport => ({ json: async () => data });
    expect(
      await listModels(
        transport({ data: [{ id: 'auto' }, { id: 'auto' }, { id: 'gpt-image-2' }] }),
        config,
      ),
    ).toEqual(['auto', 'gpt-image-2']);
    for (const data of [
      { data: [{ id: '' }] },
      { data: [{ id: 'bad\nmodel' }] },
      { models: [] },
      { data: [], has_more: true },
    ])
      await expect(listModels(transport(data), config)).rejects.toThrow('INVALID_RESPONSE');
  });
  it('文本和图片独立适配，不支持的能力不发送请求', async () => {
    let calls = 0;
    const transport: OpenAiTransport = {
      json: async () => {
        calls++;
        return {};
      },
      stream: async (_input, consume) => {
        calls++;
        consume('{}');
      },
    };
    const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', timeoutMs: 1000 };
    await expect(testModel(transport, config, 'auto', 'responses')).rejects.toThrow(
      'UNSUPPORTED_CAPABILITY',
    );
    expect(calls).toBe(0);
    await expect(testModel(transport, config, 'auto', 'chat_completions')).rejects.toThrow(
      'INVALID_RESPONSE',
    );
    await expect(testModel(transport, config, 'gpt-image-2', 'images_generations')).rejects.toThrow(
      'INVALID_RESPONSE',
    );
    expect(new UpstreamError('HTTP_401').message).not.toContain('test-key');
  });
  it('文本连接测试使用流式默认思考参数，必须收到正文及完整结束标记', async () => {
    const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', timeoutMs: 60000 };
    let answer = true,
      done = true;
    const transport: OpenAiTransport = {
      json: async () => {
        throw new Error('must stream');
      },
      stream: async (input, consume) => {
        expect(input.body).toEqual({
          model: 'unlabelled-model',
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          stream: true,
          stream_options: { include_usage: true },
          store: false,
        });
        consume(JSON.stringify({ choices: [{ delta: { reasoning_content: '内部思考' } }] }));
        consume(
          JSON.stringify({
            choices: [{ delta: { content: answer ? 'OK' : '' }, finish_reason: 'stop' }],
          }),
        );
        if (done) consume('[DONE]');
      },
    };
    await testModel(transport, config, 'unlabelled-model', 'chat_completions');
    answer = false;
    await expect(
      testModel(transport, config, 'unlabelled-model', 'chat_completions'),
    ).rejects.toThrow('INVALID_RESPONSE');
    answer = true;
    done = false;
    await expect(
      testModel(transport, config, 'unlabelled-model', 'chat_completions'),
    ).rejects.toThrow('INVALID_RESPONSE');
  });
});
