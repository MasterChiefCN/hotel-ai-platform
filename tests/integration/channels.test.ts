import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { decryptSecret } from '../../packages/security/src';
import { fixturePassword, testApplication } from '../support/application';
import { testUpstream } from '../support/upstream';
import type { ChannelDetail } from '../../packages/contracts/src/channels';

describe('渠道、模型、路由与价格（真实 API、数据库和 HTTP 上游）', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let upstream: Awaited<ReturnType<typeof testUpstream>>;
  let admin: ReturnType<typeof request.agent>;
  let ordinary: ReturnType<typeof request.agent>;
  let channelId: string;
  let modelId: string;
  let platformId: string;
  const detail = async () =>
    (await admin.get(`/api/v1/admin/channels/${channelId}`).expect(200)).body as ChannelDetail;
  async function change(
    client: typeof admin,
    path: string,
    body: object = {},
    method: 'post' | 'patch' | 'delete' = 'post',
    status: number | number[] = 201,
  ) {
    const proof = await client.get('/api/v1/auth/csrf').expect(200);
    return client[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', proof.body.csrfToken)
      .send(body)
      .expect((res) => {
        expect(Array.isArray(status) ? status : [status]).toContain(res.status);
      });
  }
  beforeAll(async () => {
    upstream = await testUpstream();
    fixture = await testApplication({ transport: upstream.transport });
    admin = request.agent(fixture.app.getHttpServer());
    ordinary = request.agent(fixture.app.getHttpServer());
    await change(admin, '/auth/setup', { username: 'channel_admin', password: fixturePassword });
    await change(ordinary, '/auth/register', {
      username: 'channel_user',
      password: fixturePassword,
    });
  });
  afterAll(async () => {
    await fixture?.close();
    await upstream?.close();
  });
  it('匿名和普通酒店用户不能读写渠道、密钥、路由和价格', async () => {
    await request(fixture.app.getHttpServer()).get('/api/v1/admin/channels').expect(401);
    for (const path of ['/admin/channels', '/admin/models']) {
      await ordinary.get(`/api/v1${path}`).expect(403);
      await change(ordinary, path, {}, 'post', 403);
    }
  });
  it('渠道密钥绑定 ID 加密，仅返回已配置状态，审计不含密钥', async () => {
    const created = await change(admin, '/admin/channels', {
      name: '开发渠道',
      baseUrl: 'https://api.example.com',
      apiKey: upstream.state.key,
      enabled: true,
      timeoutMs: 1000,
    });
    channelId = created.body.id;
    expect(created.body).toMatchObject({
      baseUrl: 'https://api.example.com/v1',
      hasApiKey: true,
      configurationVersion: 1,
    });
    expect(JSON.stringify(created.body)).not.toContain(upstream.state.key);
    const p = await fixture.database.provider.findUniqueOrThrow({ where: { id: channelId } });
    expect(p.encryptedApiKey).not.toContain(upstream.state.key);
    expect(
      decryptSecret(p.encryptedApiKey, '1'.repeat(64), `provider:${channelId}:api-key:v1`),
    ).toBe(upstream.state.key);
    expect(() =>
      decryptSecret(p.encryptedApiKey, '1'.repeat(64), 'provider:another:api-key:v1'),
    ).toThrow();
    for (const path of ['/admin/channels', `/admin/channels/${channelId}`, '/admin/models'])
      expect(JSON.stringify((await admin.get(`/api/v1${path}`)).body)).not.toContain(
        upstream.state.key,
      );
    expect(JSON.stringify(await fixture.database.auditLog.findMany())).not.toContain(
      upstream.state.key,
    );
    await change(
      admin,
      '/admin/channels',
      { name: '拒绝私网', baseUrl: 'https://127.0.0.1', apiKey: upstream.state.key },
      'post',
      400,
    );
  });
  it('拉取不添加模型，必须显式选择；只导入所选项，新增禁用且不猜测能力', async () => {
    const p = await detail();
    const preview = (
      await change(admin, `/admin/channels/${channelId}/sync`, {
        configurationVersion: p.configurationVersion,
      })
    ).body as ChannelDetail;
    expect(preview.models).toHaveLength(0);
    expect(preview.syncPreview?.added).toEqual(['auto', 'gpt-image-2']);
    expect(preview.syncPreview?.models).toEqual(['auto', 'gpt-image-2']);
    for (const selectedIndexes of [undefined, [], [0, 0], [-1], [0.5], [2], [5000]]) {
      await change(
        admin,
        `/admin/channels/${channelId}/sync/apply`,
        { configurationVersion: preview.configurationVersion, selectedIndexes },
        'post',
        400,
      );
    }
    expect((await detail()).models).toHaveLength(0);
    await change(
      admin,
      `/admin/channels/${channelId}/sync/apply`,
      { configurationVersion: p.configurationVersion, selectedIndexes: [0] },
      'post',
      409,
    );
    const partial = (
      await change(admin, `/admin/channels/${channelId}/sync/apply`, {
        configurationVersion: preview.configurationVersion,
        selectedIndexes: [0],
      })
    ).body as ChannelDetail;
    expect(partial.models.map((m) => m.upstreamId)).toEqual(['auto']);
    expect(partial.syncPreview?.added).toEqual(['gpt-image-2']);
    await change(
      admin,
      `/admin/channels/${channelId}/sync/apply`,
      { configurationVersion: partial.configurationVersion, selectedIndexes: [0] },
      'post',
      409,
    );
    const applied = (
      await change(admin, `/admin/channels/${channelId}/sync/apply`, {
        configurationVersion: partial.configurationVersion,
        selectedIndexes: [1],
      })
    ).body as ChannelDetail;
    expect(applied.syncPreview?.added).toEqual([]);
    expect(applied.models).toHaveLength(2);
    for (const model of applied.models)
      expect(model).toMatchObject({
        enabled: false,
        protocol: 'unconfigured',
        capabilities: [],
        source: 'sync',
      });
    modelId = applied.models.find((m) => m.upstreamId === 'auto')!.id;
  });
  it('错误同步保留原目录，不泄露上游正文；手动别名可独立配置', async () => {
    const before = await detail();
    upstream.state.status = 401;
    const failed = await change(
      admin,
      `/admin/channels/${channelId}/sync`,
      { configurationVersion: before.configurationVersion },
      'post',
      400,
    );
    expect(JSON.stringify(failed.body)).toContain('HTTP_401');
    expect(JSON.stringify(failed.body)).not.toContain(upstream.state.key);
    expect((await detail()).models).toEqual(before.models);
    upstream.state.status = 200;
    upstream.state.invalid = true;
    await change(
      admin,
      `/admin/channels/${channelId}/sync`,
      { configurationVersion: before.configurationVersion },
      'post',
      400,
    );
    upstream.state.invalid = false;
    await change(admin, `/admin/channels/${channelId}/models`, {
      configurationVersion: before.configurationVersion,
      model: {
        upstreamId: 'manual-alias',
        protocol: 'chat_completions',
        capabilities: ['text'],
        enabled: false,
      },
    });
  });
  it('启用模型先明确能力；不允许伪装成不支持的协议', async () => {
    let p = await detail();
    await change(
      admin,
      `/admin/channels/${channelId}/models/${modelId}`,
      {
        configurationVersion: p.configurationVersion,
        model: { upstreamId: 'auto', protocol: 'responses', capabilities: ['text'], enabled: true },
      },
      'patch',
      400,
    );
    await change(
      admin,
      `/admin/channels/${channelId}/models/${modelId}`,
      {
        configurationVersion: p.configurationVersion,
        model: {
          upstreamId: 'auto',
          protocol: 'images_generations',
          capabilities: ['text'],
          enabled: true,
        },
      },
      'patch',
      400,
    );
    await change(
      admin,
      `/admin/channels/${channelId}/models/${modelId}`,
      {
        configurationVersion: p.configurationVersion,
        model: {
          upstreamId: 'auto',
          protocol: 'chat_completions',
          capabilities: ['text'],
          enabled: true,
        },
      },
      'patch',
      200,
    );
    p = await detail();
    const image = p.models.find((m) => m.upstreamId === 'gpt-image-2')!;
    await change(
      admin,
      `/admin/channels/${channelId}/models/${image.id}`,
      {
        configurationVersion: p.configurationVersion,
        model: {
          upstreamId: image.upstreamId,
          protocol: 'images_generations',
          capabilities: ['image-generation'],
          enabled: true,
        },
      },
      'patch',
      200,
    );
  });
  it('文本和图片连接测试只需管理员会话和模型参数，调用正确端点并记录审计', async () => {
    const p = await detail();
    await change(
      admin,
      `/admin/channels/${channelId}/test`,
      { providerModelId: 'invalid' },
      'post',
      400,
    );
    for (const model of p.models.filter((m) => m.enabled)) {
      const result = await change(admin, `/admin/channels/${channelId}/test`, {
        providerModelId: model.id,
      });
      expect(result.body).toMatchObject({ success: true, code: 'OK', mayHaveIncurredCost: true });
    }
    expect(upstream.state.calls.find((c) => c.endpoint === 'chat/completions')?.body).toMatchObject(
      { model: 'auto', stream: true },
    );
    const textTest = upstream.state.calls.find((c) => c.endpoint === 'chat/completions')!.body!;
    for (const key of [
      'max_tokens',
      'thinking',
      'enable_thinking',
      'reasoning_effort',
      'thinking_budget',
    ])
      expect(textTest).not.toHaveProperty(key);
    expect(
      upstream.state.calls.find((c) => c.endpoint === 'images/generations')?.body,
    ).toMatchObject({ model: 'gpt-image-2', n: 1, quality: 'low' });
    const logs = await fixture.database.auditLog.findMany({
      where: { action: { startsWith: 'channel.test-' } },
    });
    expect(logs).toHaveLength(4);
    expect(JSON.stringify(logs)).not.toContain(upstream.state.key);
    upstream.state.status = 500;
    const failed = await change(admin, `/admin/channels/${channelId}/test`, {
      providerModelId: modelId,
    });
    expect(failed.body).toMatchObject({ success: false, code: 'HTTP_500' });
    expect(JSON.stringify(failed.body)).not.toContain(upstream.state.key);
    upstream.state.status = 200;
  });
  it('平台模型默认禁用，能力不兼容路由被拒绝，启用需要路由和当前价格', async () => {
    const created = await change(admin, '/admin/models', {
      slug: 'hotel-text',
      name: '酒店文本',
      kind: 'text',
    });
    platformId = created.body.id;
    expect(created.body.enabled).toBe(false);
    await change(admin, `/admin/models/${platformId}`, { enabled: true }, 'patch', 400);
    const p = await detail();
    const image = p.models.find((m) => m.upstreamId === 'gpt-image-2')!;
    await change(
      admin,
      `/admin/models/${platformId}/routes`,
      { providerModelId: image.id, enabled: true, priority: 100 },
      'post',
      400,
    );
    await change(admin, `/admin/models/${platformId}/routes`, {
      providerModelId: modelId,
      enabled: true,
      priority: 10,
    });
    await change(admin, `/admin/models/${platformId}`, { enabled: true }, 'patch', 400);
    await change(
      admin,
      `/admin/models/${platformId}/price`,
      {
        creditRates: {
          schemaVersion: 1,
          kind: 'text',
          inputPerMillion: '9007199254740993',
          cachedInputPerMillion: '0',
          outputPerMillion: '1000',
        },
      },
      'patch',
      200,
    );
    await change(admin, `/admin/models/${platformId}`, { enabled: true }, 'patch', 200);
    const listed = await admin.get('/api/v1/admin/models').expect(200);
    expect(listed.body[0].routes[0].usable).toBe(true);
    expect(JSON.stringify(listed.body)).not.toContain(upstream.state.key);
  });
  it('保存立即覆盖当前价格，拒绝浮点、计划时间、错误能力与越权', async () => {
    const path = `/admin/models/${platformId}/price`;
    const rates = {
      schemaVersion: 1,
      kind: 'text',
      inputPerMillion: '10',
      cachedInputPerMillion: '1',
      outputPerMillion: '20',
    };
    await change(admin, path, { creditRates: { ...rates, inputPerMillion: 1.555 } }, 'patch', 400);
    await change(
      admin,
      path,
      { effectiveAt: '2090-01-01T00:00:00Z', creditRates: rates },
      'patch',
      400,
    );
    await change(
      admin,
      path,
      {
        creditRates: { kind: 'image-generation', schemaVersion: 2, creditsPerImage: '10' },
      },
      'patch',
      400,
    );
    await change(ordinary, path, { creditRates: rates }, 'patch', 403);
    const clients = [
      request.agent(fixture.app.getHttpServer()),
      request.agent(fixture.app.getHttpServer()),
    ];
    await Promise.all(
      clients.map((client) =>
        change(
          client,
          '/auth/login',
          { identifier: 'channel_admin', password: fixturePassword },
          'post',
          200,
        ),
      ),
    );
    const prices = await Promise.all(
      clients.map((client, i) =>
        change(
          client,
          path,
          { creditRates: { ...rates, inputPerMillion: String(i) } },
          'patch',
          200,
        ),
      ),
    );
    const listed = await admin.get('/api/v1/admin/models').expect(200);
    const current = listed.body.find((m: { id: string }) => m.id === platformId);
    expect(prices.map((price) => price.body.creditRates)).toContainEqual(current.creditRates);
    expect(current).not.toHaveProperty('prices');
    const saved = await change(admin, path, { creditRates: rates }, 'patch', 200);
    expect(saved.body).toEqual({
      creditRates: {
        ...rates,
        inputPerMillion: '10.00',
        cachedInputPerMillion: '1.00',
        outputPerMillion: '20.00',
      },
    });
    const actions = await fixture.database.auditLog.count({
      where: { action: 'model.price-save', targetId: platformId },
    });
    expect(actions).toBe(4);
  });
  it('选择性导入不改动已有同步模型和路由，并发确认只创建一次', async () => {
    const originalModels = upstream.state.models;
    try {
      const channel = (
        await change(admin, '/admin/channels', {
          name: '选择性导入',
          baseUrl: 'https://api.example.com',
          apiKey: upstream.state.key,
          enabled: true,
        })
      ).body as ChannelDetail;
      const path = `/admin/channels/${channel.id}`;
      let p = (
        await change(admin, `${path}/sync`, {
          configurationVersion: channel.configurationVersion,
        })
      ).body as ChannelDetail;
      p = (
        await change(admin, `${path}/sync/apply`, {
          configurationVersion: p.configurationVersion,
          selectedIndexes: [0],
        })
      ).body as ChannelDetail;
      const existing = p.models[0]!;
      await change(
        admin,
        `${path}/models/${existing.id}`,
        {
          configurationVersion: p.configurationVersion,
          model: {
            upstreamId: existing.upstreamId,
            protocol: 'chat_completions',
            capabilities: ['text'],
            enabled: true,
          },
        },
        'patch',
        200,
      );
      const platform = (
        await change(admin, '/admin/models', {
          slug: 'selective-import',
          name: '选择性导入',
          kind: 'text',
        })
      ).body;
      await change(admin, `/admin/models/${platform.id}/routes`, {
        providerModelId: existing.id,
        enabled: true,
        priority: 10,
      });
      const before = (await admin.get(`/api/v1${path}`).expect(200)).body as ChannelDetail;
      upstream.state.models = ['gpt-image-2', 'new-unselected'];
      p = (
        await change(admin, `${path}/sync`, {
          configurationVersion: before.configurationVersion,
        })
      ).body as ChannelDetail;
      expect(p.syncPreview?.missing).toEqual(['auto']);
      const imported = (
        await change(admin, `${path}/sync/apply`, {
          configurationVersion: p.configurationVersion,
          selectedIndexes: [0],
        })
      ).body as ChannelDetail;
      expect(imported.models.find((m) => m.id === existing.id)).toEqual(before.models[0]);
      expect(imported.models.map((m) => m.upstreamId)).toEqual(['auto', 'gpt-image-2']);
      expect(
        (
          await fixture.database.modelRoute.findFirstOrThrow({
            where: { platformModelId: platform.id },
          })
        ).enabled,
      ).toBe(true);
      const attempts = await Promise.all(
        [0, 1].map(() =>
          change(
            admin,
            `${path}/sync/apply`,
            {
              configurationVersion: imported.configurationVersion,
              selectedIndexes: [1],
            },
            'post',
            [201, 409],
          ),
        ),
      );
      expect(attempts.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(
        await fixture.database.providerModel.count({
          where: { providerId: channel.id, upstreamId: 'new-unselected' },
        }),
      ).toBe(1);
      const after = (await admin.get(`/api/v1${path}`).expect(200)).body as ChannelDetail;
      expect(after.models.find((m) => m.id === existing.id)).toEqual(before.models[0]);
    } finally {
      upstream.state.models = originalModels;
    }
  });
  for (const count of [50, 5000]) {
    // PGlite Socket 直接将 TCP 分片交给 WASM，不能处理超过一帧的大型 Bind 消息。
    // 最大批量由 CI 的真实 PostgreSQL 验证，本机仍验证长标识的批量选择。
    it.skipIf(count === 5000 && !process.env.TEST_DATABASE_URL)(
      `${count} 个长模型标识可通过紧凑选择在 JSON 限制内全部导入`,
      async () => {
        const originalModels = upstream.state.models;
        try {
          upstream.state.models = Array.from(
            { length: count },
            (_, index) => `model-${String(index).padStart(4, '0')}-${'x'.repeat(180)}`,
          );
          const channel = (
            await change(admin, '/admin/channels', {
              name: '批量导入',
              baseUrl: 'https://api.example.com',
              apiKey: upstream.state.key,
            })
          ).body as ChannelDetail;
          const p = (
            await change(admin, `/admin/channels/${channel.id}/sync`, {
              configurationVersion: channel.configurationVersion,
            })
          ).body as ChannelDetail;
          expect(p.syncPreview?.models).toHaveLength(count);
          const imported = (
            await change(admin, `/admin/channels/${channel.id}/sync/apply`, {
              configurationVersion: p.configurationVersion,
              selectedIndexes: Array.from({ length: count }, (_, index) => index),
            })
          ).body as ChannelDetail;
          expect(imported.models).toHaveLength(count);
          expect(imported.syncPreview?.added).toEqual([]);
          expect(imported.models.every((m) => !m.enabled && m.protocol === 'unconfigured')).toBe(
            true,
          );
        } finally {
          upstream.state.models = originalModels;
        }
      },
    );
  }
  it('上游移除只停用同步模型和路由，手动别名与历史价格保留；恢复不会自动启用', async () => {
    upstream.state.models = [];
    let p = await detail();
    p = (
      await change(admin, `/admin/channels/${channelId}/sync`, {
        configurationVersion: p.configurationVersion,
      })
    ).body;
    expect(p.syncPreview?.missing).toEqual(['auto', 'gpt-image-2']);
    await change(admin, `/admin/channels/${channelId}/sync/availability`, {
      configurationVersion: p.configurationVersion,
    });
    p = await detail();
    expect(p.models.find((m) => m.id === modelId)).toMatchObject({
      enabled: false,
      available: false,
    });
    expect(p.models.find((m) => m.upstreamId === 'manual-alias')?.available).toBe(true);
    expect(
      (await fixture.database.platformModel.findUniqueOrThrow({ where: { id: platformId } }))
        .creditRates,
    ).toMatchObject({
      inputPerMillion: '10.00',
      cachedInputPerMillion: '1.00',
      outputPerMillion: '20.00',
    });
    expect(
      (
        await fixture.database.modelRoute.findFirstOrThrow({
          where: { platformModelId: platformId },
        })
      ).enabled,
    ).toBe(false);
    upstream.state.models = ['auto', 'gpt-image-2', 'unselected-model'];
    p = (
      await change(admin, `/admin/channels/${channelId}/sync`, {
        configurationVersion: p.configurationVersion,
      })
    ).body;
    expect(p.syncPreview?.restored).toEqual(['auto', 'gpt-image-2']);
    await change(admin, `/admin/channels/${channelId}/sync/availability`, {
      configurationVersion: p.configurationVersion,
    });
    expect((await detail()).models.find((m) => m.id === modelId)).toMatchObject({
      enabled: false,
      available: true,
      protocol: 'chat_completions',
    });
    expect((await detail()).models.some((m) => m.upstreamId === 'unselected-model')).toBe(false);
    upstream.state.models = ['auto', 'gpt-image-2'];
  });
  it('轮换密钥发生于拉取途中时，旧结果不能覆盖当前配置', async () => {
    let release!: () => void;
    upstream.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const p = await detail();
    const calls = upstream.state.calls.length;
    const pending = change(
      admin,
      `/admin/channels/${channelId}/sync`,
      { configurationVersion: p.configurationVersion },
      'post',
      409,
    );
    try {
      await expect
        .poll(() => upstream.state.calls.length, { timeout: 2000 })
        .toBeGreaterThan(calls);
      await change(
        admin,
        `/admin/channels/${channelId}`,
        { configurationVersion: p.configurationVersion, apiKey: 'rotated-fixture-key' },
        'patch',
        200,
      );
    } finally {
      release();
      upstream.state.hold = null;
    }
    await pending;
    upstream.state.key = 'rotated-fixture-key';
    expect((await detail()).syncPreview).toBeNull();
    const stored = await fixture.database.provider.findUniqueOrThrow({ where: { id: channelId } });
    expect(
      decryptSecret(stored.encryptedApiKey, '1'.repeat(64), `provider:${channelId}:api-key:v1`),
    ).toBe(upstream.state.key);
  });
  it('管理员在等待上游时被停用，完成后的同步结果不得写入', async () => {
    const userId = (await ordinary.get('/api/v1/auth/me').expect(200)).body.id as string;
    await change(admin, `/admin/users/${userId}`, { platformRole: 'ADMIN' }, 'patch', 200);
    const secondary = request.agent(fixture.app.getHttpServer());
    await change(
      secondary,
      '/auth/login',
      { identifier: 'channel_user', password: fixturePassword },
      'post',
      200,
    );
    const before = await detail();
    const calls = upstream.state.calls.length;
    let release!: () => void;
    upstream.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = change(
      secondary,
      `/admin/channels/${channelId}/sync`,
      { configurationVersion: before.configurationVersion },
      'post',
      403,
    );
    try {
      await expect
        .poll(() => upstream.state.calls.length, { timeout: 2000 })
        .toBeGreaterThan(calls);
      await change(admin, `/admin/users/${userId}`, { status: 'DISABLED' }, 'patch', 200);
    } finally {
      release();
      upstream.state.hold = null;
    }
    await pending;
    expect((await detail()).configurationVersion).toBe(before.configurationVersion);
    expect((await detail()).syncPreview).toBeNull();
  });
  it('数据库检查超时、版本与可用性，归档保留模型并拒绝后续修改', async () => {
    await expect(
      fixture.database.provider.update({ where: { id: channelId }, data: { timeoutMs: 0 } }),
    ).rejects.toThrow();
    await expect(
      fixture.database.provider.update({
        where: { id: channelId },
        data: { configurationVersion: 0 },
      }),
    ).rejects.toThrow();
    await expect(
      fixture.database.providerModel.update({
        where: { id: modelId },
        data: { enabled: true, available: false },
      }),
    ).rejects.toThrow();
    const p = await detail();
    await change(
      admin,
      `/admin/channels/${channelId}`,
      { configurationVersion: p.configurationVersion },
      'delete',
      200,
    );
    const archived = await detail();
    expect(archived.archivedAt).toBeTruthy();
    expect(archived.enabled).toBe(false);
    expect(archived.models.length).toBe(3);
    await change(
      admin,
      `/admin/channels/${channelId}/sync`,
      { configurationVersion: archived.configurationVersion },
      'post',
      404,
    );
    await expect(
      fixture.database.provider.update({ where: { id: channelId }, data: { enabled: true } }),
    ).rejects.toThrow();
  });
});
