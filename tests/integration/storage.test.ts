import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { fixturePassword, testApplication } from '../support/application';
import { CosObjectStore, LocalObjectStore } from '../../packages/storage/src';
import { decryptSecret } from '../../packages/security/src';
import type { StorageView } from '../../packages/contracts/src/storage';

describe('存储配置、动态切换与私有文件（真实数据库/API，模拟 COS）', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: ReturnType<typeof request.agent>;
  let user: ReturnType<typeof request.agent>;
  const probe = { check: vi.fn(async () => {}) };
  const credentials = {
    secretId: 'storage-test-id',
    secretKey: 'storage-test-secret',
    securityToken: 'storage-test-token',
  };
  const configuration = {
    bucket: 'hotel-assets-1250000000',
    region: 'ap-guangzhou',
    endpoint: 'https://cos.example.com',
    cdnDomain: null as string | null,
    prefix: 'hotel-ai',
    signedUrlTtlSeconds: 120,
  };
  const view = async () =>
    (await admin.get('/api/v1/admin/storage').expect(200)).body as StorageView;
  async function post(client: typeof admin, path: string, body: object, status = 201) {
    const csrf = await client.get('/api/v1/auth/csrf').expect(200);
    return client
      .post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf.body.csrfToken)
      .send(body)
      .expect(status);
  }
  async function change(body: object, status = 201, path = '/admin/storage') {
    return post(admin, path, { revision: (await view()).revision, ...body }, status);
  }
  beforeAll(async () => {
    fixture = await testApplication({ storageProbe: probe });
    admin = request.agent(fixture.app.getHttpServer());
    user = request.agent(fixture.app.getHttpServer());
    await post(admin, '/auth/setup', { username: 'storage_admin', password: fixturePassword });
    await post(user, '/auth/register', { username: 'storage_user', password: fixturePassword });
  });
  beforeEach(async () => {
    await fixture.database.authRateLimit.deleteMany({});
    probe.check.mockReset().mockResolvedValue(undefined);
  });
  afterAll(async () => {
    await fixture?.close();
  });
  it('空配置默认本地持久化；匿名、普通用户和缺失 CSRF 不能访问管理变更', async () => {
    expect(await view()).toMatchObject({
      enabled: false,
      activeDriver: 'local',
      revision: 1,
      hasCredentials: false,
      testedAt: null,
      endpoint: '',
      cdnDomain: null,
    });
    expect((await fixture.storage.forWrite()).store).toBeInstanceOf(LocalObjectStore);
    await request(fixture.app.getHttpServer()).get('/api/v1/admin/storage').expect(401);
    await user.get('/api/v1/admin/storage').expect(403);
    await post(user, '/admin/storage', {}, 403);
    await post(user, '/admin/storage/test', {}, 403);
    await admin.post('/api/v1/admin/storage').send({ enabled: true }).expect(403);
    expect(probe.check).not.toHaveBeenCalled();
  });
  it('管理员登录后保存配置无需重复密码，字段仍校验；凭据认证加密且 API/审计不泄露', async () => {
    await change(
      {
        enabled: false,
        configuration: { ...configuration, bucket: 'https://127.0.0.1' },
        credentials,
      },
      400,
    );
    await change(
      {
        enabled: false,
        configuration: { ...configuration, region: 'ap-guangzhou.evil.example' },
        credentials,
      },
      400,
    );
    await change(
      { enabled: false, configuration: { ...configuration, prefix: '../escape' }, credentials },
      400,
    );
    await change({ enabled: true }, 400);
    for (const patch of [
      { endpoint: undefined },
      { endpoint: 'https://127.0.0.1' },
      { endpoint: 'http://cos.example.com' },
      { cdnDomain: 'https://cdn.example.com/private' },
      { cdnDomain: 'http://cdn.example.com' },
    ])
      await change(
        { enabled: false, configuration: { ...configuration, ...patch }, credentials },
        400,
      );
    const saved = await change({ enabled: false, configuration, credentials });
    expect(saved.body).toMatchObject({
      enabled: false,
      hasCredentials: true,
      hasSecurityToken: true,
      testedAt: null,
    });
    const row = await fixture.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    expect(
      JSON.parse(
        decryptSecret(row.encryptedCredentials!, '1'.repeat(64), 'storage:cos:credentials:v1'),
      ),
    ).toEqual(credentials);
    expect(() =>
      decryptSecret(row.encryptedCredentials!, '1'.repeat(64), 'smtp-password'),
    ).toThrow();
    for (const secret of Object.values(credentials)) {
      expect(JSON.stringify(saved.body)).not.toContain(secret);
      expect(JSON.stringify(await view())).not.toContain(secret);
      expect(JSON.stringify(await fixture.database.auditLog.findMany())).not.toContain(secret);
      expect(row.encryptedCredentials).not.toContain(secret);
    }
    expect(probe.check).not.toHaveBeenCalled();
  });
  it('未通过测试不能启用；失败脱敏、不伪造通过、不发出第二次请求', async () => {
    await change({ enabled: true }, 400);
    probe.check.mockRejectedValueOnce(new Error(`provider error ${credentials.secretKey}`));
    const failed = await change({}, 400, '/admin/storage/test');
    expect(failed.text).not.toContain(credentials.secretKey);
    expect(failed.body.message).toContain('COS 测试失败');
    expect(await view()).toMatchObject({ enabled: false, testedAt: null });
    expect(probe.check).toHaveBeenCalledTimes(1);
    await change({ enabled: true }, 400);
  });
  it('通过测试后启用立即影响新写入；本地旧文件仍从原位置读取', async () => {
    await fixture.storage.local.put(
      'hotel-ai/users/test/old.txt',
      Buffer.from('local-old'),
      'text/plain',
    );
    await change({}, 201, '/admin/storage/test');
    expect(probe.check).toHaveBeenCalledWith(
      { ...configuration, ...credentials },
      expect.any(String),
    );
    expect((await view()).testedAt).toBeTruthy();
    await change({ enabled: true });
    const selection = await fixture.storage.forWrite();
    expect(selection).toMatchObject({
      driver: 'cos',
      bucket: configuration.bucket,
      region: configuration.region,
    });
    expect(selection.store).toBeInstanceOf(CosObjectStore);
    const old = await fixture.storage.forAsset({
      storageDriver: 'local',
      bucket: 'local',
      region: 'local',
      objectKey: 'hotel-ai/users/test/old.txt',
    });
    expect(old).toBe(fixture.storage.local);
    await change({ enabled: true, configuration: { ...configuration, prefix: 'changed' } }, 400);
    await change({}, 400, '/admin/storage/test');
    expect((await view()).enabled).toBe(true);
  });
  it('停用后立即回到本地，保留 COS 凭据与旧素材原桶位置；改配置使测试失效', async () => {
    await change({ enabled: false });
    expect((await fixture.storage.forWrite()).store).toBeInstanceOf(LocalObjectStore);
    const original = await fixture.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    await change({
      enabled: false,
      configuration: {
        ...configuration,
        bucket: 'another-bucket-1250000000',
        region: 'ap-shanghai',
        endpoint: 'https://another-bucket-1250000000.cos.ap-shanghai.myqcloud.com',
        cdnDomain: 'https://new-cdn.example.com',
        prefix: 'new-prefix',
      },
    });
    const row = await fixture.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    expect(row.encryptedCredentials).toBe(original.encryptedCredentials);
    expect(row.testedAt).toBeNull();
    await change({ enabled: true }, 400);
    const oldCos = await fixture.storage.forAsset({
      storageDriver: 'cos',
      bucket: configuration.bucket,
      region: configuration.region,
      objectKey: 'hotel-ai/users/user-a/old.png',
    });
    const url = await oldCos.signedDownloadUrl('hotel-ai/users/user-a/old.png');
    expect(new URL(url).hostname).toBe('hotel-assets-1250000000.cos.ap-guangzhou.myqcloud.com');
  });
  it('公开 CDN 保存/启用后用于同桶全部前缀的文件；清空后恢复 Endpoint 签名，变更使连接测试失效', async () => {
    await change({
      enabled: false,
      configuration: {
        ...configuration,
        endpoint: configuration.endpoint.slice(8) + '/',
        cdnDomain: 'https://CDN.example.com/',
      },
    });
    expect(await view()).toMatchObject({
      endpoint: configuration.endpoint,
      cdnDomain: 'https://cdn.example.com',
      testedAt: null,
    });
    await change({ enabled: true }, 400);
    await change({}, 201, '/admin/storage/test');
    await change({ enabled: true });
    const selection = await fixture.storage.forWrite();
    const key = 'hotel-ai/users/user-a/image.png';
    expect(selection.store.publicDownloads).toBe(true);
    expect(await selection.store.signedDownloadUrl(key)).toBe(`https://cdn.example.com/${key}`);
    await change({ enabled: false });
    // 停用只改变写入目的地；同桶历史 COS 文件仍使用公开 CDN。
    const old = await fixture.storage.forAsset({
      storageDriver: 'cos',
      bucket: configuration.bucket,
      region: configuration.region,
      objectKey: 'old-prefix/users/user-a/image.png',
    });
    expect(await old.signedDownloadUrl('old-prefix/users/user-a/image.png')).toBe(
      'https://cdn.example.com/old-prefix/users/user-a/image.png',
    );
    const owner = await fixture.database.user.findUniqueOrThrow({
      where: { username: 'storage_user' },
    });
    const asset = await fixture.database.asset.create({
      data: {
        userId: owner.id,
        storageDriver: 'cos',
        bucket: configuration.bucket,
        region: configuration.region,
        objectKey: key,
        contentType: 'image/png',
        sizeBytes: 12,
      },
    });
    // 模拟追加迁移后的历史文件索引，不再绕过统一素材授权直接使用 Asset。
    await fixture.database.material.create({
      data: {
        id: asset.id,
        userId: owner.id,
        source: 'AIGC',
        name: '历史文件',
        state: 'READY',
        legacyAssetId: asset.id,
        files: {
          create: {
            role: 'ORIGINAL',
            storageDriver: asset.storageDriver,
            bucket: asset.bucket,
            region: asset.region,
            objectKey: asset.objectKey,
            contentType: asset.contentType,
            sizeBytes: asset.sizeBytes,
            state: 'READY',
            accounted: true,
          },
        },
      },
    });
    await fixture.database.storageAccount.upsert({
      where: { userId: owner.id },
      create: { userId: owner.id, usedBytes: asset.sizeBytes },
      update: { usedBytes: { increment: asset.sizeBytes } },
    });
    const path = `/api/v1/generations/assets/${asset.id}/download`;
    expect((await user.get(path).expect(200)).body).toEqual({
      url: `https://cdn.example.com/${key}`,
      expiresIn: null,
    });
    await admin.get(path).expect(404);
    await request(fixture.app.getHttpServer()).get(path).expect(401);
    await change({ enabled: false, configuration: { ...configuration, cdnDomain: '  ' } });
    expect(await view()).toMatchObject({ cdnDomain: null, testedAt: null });
    const direct = await fixture.storage.forAsset({
      storageDriver: 'cos',
      bucket: configuration.bucket,
      region: configuration.region,
      objectKey: key,
    });
    const url = new URL(await direct.signedDownloadUrl(key));
    expect(url.origin).toBe(configuration.endpoint);
    expect(url.searchParams.has('q-signature')).toBe(true);
    const directResponse = (await user.get(path).expect(200)).body;
    expect(directResponse.expiresIn).toBe(300);
    expect(new URL(directResponse.url).origin).toBe(configuration.endpoint);
    expect(new URL(directResponse.url).searchParams.has('q-signature')).toBe(true);
  });
  it('乐观版本拒绝两个管理员相互覆盖，也不允许旧版本启用', async () => {
    const stale = await view();
    await change({ enabled: false, configuration });
    await post(admin, '/admin/storage', { revision: stale.revision, enabled: true }, 409);
    await post(admin, '/admin/storage/test', { revision: stale.revision }, 409);
    expect(probe.check).not.toHaveBeenCalled();
  });
  it('测试期间配置变化，返回后丢弃结果，不允许据此启用', async () => {
    probe.check.mockImplementationOnce(async () => {
      await fixture.database.storageSettings.update({
        where: { id: 'default' },
        data: { revision: { increment: 1 }, testedAt: null },
      });
    });
    await change({}, 409, '/admin/storage/test');
    expect((await view()).testedAt).toBeNull();
  });
  it('网络请求期间被撤销的管理员会话不能保存测试结果', async () => {
    const actor = await fixture.database.user.findUniqueOrThrow({
      where: { username: 'storage_admin' },
    });
    probe.check.mockImplementationOnce(async () => {
      await fixture.database.session.updateMany({
        where: { userId: actor.id },
        data: { revokedAt: new Date() },
      });
    });
    await change({}, 403, '/admin/storage/test');
    expect(
      (await fixture.database.storageSettings.findUniqueOrThrow({ where: { id: 'default' } }))
        .testedAt,
    ).toBeNull();
    await post(
      admin,
      '/auth/login',
      { identifier: 'storage_admin', password: fixturePassword },
      200,
    );
  });
  it('本地下载必须有有效签名；重建选择器和切换配置不影响已有私有链接', async () => {
    const key = 'hotel-ai/users/user-a/download.txt';
    await fixture.storage.local.put(key, Buffer.from('private-local-content'), 'text/plain');
    const url = await fixture.storage.local.signedDownloadUrl(key, 120);
    const response = await request(fixture.app.getHttpServer()).get(url).expect(200);
    expect(response.text).toBe('private-local-content');
    expect(response.headers['content-disposition']).toBe('attachment');
    expect(response.headers['cache-control']).toContain('no-store');
    await request(fixture.app.getHttpServer()).get(url.replace('user-a', 'user-b')).expect(403);
    const expired = new URL(url, 'http://test');
    expired.searchParams.set('expires', '1000000000');
    await request(fixture.app.getHttpServer())
      .get(expired.pathname + expired.search)
      .expect(403);
    await request(fixture.app.getHttpServer())
      .get('/api/v1/storage/local-download?key=' + key)
      .expect(400);
    await request(fixture.app.getHttpServer())
      .get(await fixture.storage.local.signedDownloadUrl('missing/file.txt'))
      .expect(404);
  });
  it('数据库拒绝无测试或凭据的启用、无效 TTL、非单例与未知素材后端', async () => {
    await expect(
      fixture.database.$executeRawUnsafe(
        'UPDATE "StorageSettings" SET enabled=true, "testedAt"=NULL',
      ),
    ).rejects.toThrow();
    await expect(
      fixture.database.$executeRawUnsafe('UPDATE "StorageSettings" SET "signedUrlTtlSeconds"=3601'),
    ).rejects.toThrow();
    for (const sql of [
      'UPDATE "StorageSettings" SET endpoint=\'\'',
      'UPDATE "StorageSettings" SET endpoint=\'https://127.0.0.1\'',
      'UPDATE "StorageSettings" SET endpoint=\'https://cos.example.com/path\'',
      'UPDATE "StorageSettings" SET "cdnDomain"=\'http://cdn.example.com\'',
      'UPDATE "StorageSettings" SET "cdnDomain"=\'https://cdn.example.com/path\'',
      'UPDATE "StorageSettings" SET "cdnDomain"=\'https://cdn.local\'',
    ])
      await expect(fixture.database.$executeRawUnsafe(sql)).rejects.toThrow();
    await expect(
      fixture.database.$executeRawUnsafe('INSERT INTO "StorageSettings" (id) VALUES (\'another\')'),
    ).rejects.toThrow();
    const actor = await fixture.database.user.findUniqueOrThrow({
      where: { username: 'storage_admin' },
    });
    await expect(
      fixture.database.asset.create({
        data: {
          userId: actor.id,
          storageDriver: 'unknown',
          bucket: 'x',
          region: 'x',
          objectKey: 'x',
          contentType: 'text/plain',
          sizeBytes: 1,
        },
      }),
    ).rejects.toThrow();
  });
});
