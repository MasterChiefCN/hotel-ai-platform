import request from 'supertest';
import { randomBytes } from 'node:crypto';
import { testApplication } from './application';
import type { ChannelDetail } from '../../packages/contracts/src/channels';

// 显式运行，绝不由 Vitest/Playwright/普通 CI 自动调用。使用临时独立数据库。
async function main() {
  const baseUrl = process.env.LIVE_CHANNEL_BASE_URL;
  const apiKey = process.env.LIVE_CHANNEL_API_KEY;
  if (process.env.LIVE_CHANNEL_ACK_COST !== 'yes' || !baseUrl || !apiKey)
    throw new Error(
      '请设置 LIVE_CHANNEL_BASE_URL、LIVE_CHANNEL_API_KEY 和 LIVE_CHANNEL_ACK_COST=yes；此测试会调用真实上游并可能收费',
    );
  const textModel = process.env.LIVE_CHANNEL_TEXT_MODEL ?? 'auto';
  const imageModel = process.env.LIVE_CHANNEL_IMAGE_MODEL ?? 'gpt-image-2';
  const fixture = await testApplication();
  try {
    const agent = request.agent(fixture.app.getHttpServer());
    const password = `A1${randomBytes(10).toString('base64url')}`;
    async function mutate(
      path: string,
      body: object,
      method: 'post' | 'patch' = 'post',
      expected = 201,
    ) {
      const proof = await agent.get('/api/v1/auth/csrf').expect(200);
      const response = await agent[method](`/api/v1${path}`)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', proof.body.csrfToken)
        .send(body);
      // 不输出完整请求/响应，防止测试框架错误回显凭据或上游生成内容。
      if (response.status !== expected)
        throw new Error(`Live API ${path.split('/').at(-1)} failed: HTTP ${response.status}`);
      return response.body;
    }
    await mutate('/auth/setup', { username: 'live_channel_admin', password });
    const channel = await mutate('/admin/channels', {
      name: '临时开发测试渠道',
      baseUrl,
      apiKey,
      timeoutMs: 180000,
    });
    const synced = (await mutate(`/admin/channels/${channel.id}/sync`, {
      configurationVersion: channel.configurationVersion,
    })) as ChannelDetail;
    // 显式开发测试也只添加本次要验证的两个模型，不自动导入整个渠道。
    const selectedIndexes = (synced.syncPreview?.models ?? [])
      .map((id, index) => ({ id, index }))
      .filter(({ id }) => id === textModel || id === imageModel)
      .map(({ index }) => index);
    let detail = selectedIndexes.length
      ? ((await mutate(`/admin/channels/${channel.id}/sync/apply`, {
          configurationVersion: synced.configurationVersion,
          selectedIndexes,
        })) as ChannelDetail)
      : synced;
    console.log(JSON.stringify({ step: 'models', count: detail.models.length }));
    for (const [upstreamId, protocol, capability] of [
      [textModel, 'chat_completions', 'text'],
      [imageModel, 'images_generations', 'image-generation'],
    ]) {
      const model = detail.models.find((m) => m.upstreamId === upstreamId);
      const saved = await mutate(
        `/admin/channels/${channel.id}/models${model ? `/${model.id}` : ''}`,
        {
          configurationVersion: detail.configurationVersion,
          model: { upstreamId, protocol, capabilities: [capability], enabled: false },
        },
        model ? 'patch' : 'post',
        model ? 200 : 201,
      );
      const result = await mutate(`/admin/channels/${channel.id}/test`, {
        providerModelId: saved.id,
      });
      console.log(
        JSON.stringify({
          step: capability,
          model: upstreamId,
          success: result.success,
          code: result.code,
          elapsedMs: result.elapsedMs,
        }),
      );
      if (!result.success) throw new Error(`Live ${capability} test failed: ${result.code}`);
      detail = (await agent.get(`/api/v1/admin/channels/${channel.id}`).expect(200))
        .body as ChannelDetail;
    }
  } finally {
    await fixture.close();
  }
}
main().catch(() => {
  console.error('真实渠道测试未通过；仅检查上述脱敏状态，不自动重试。');
  process.exitCode = 1;
});
