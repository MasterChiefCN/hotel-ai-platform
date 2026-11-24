import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { testApplication, fixturePassword } from '../support/application';
import { fixturePng } from '../support/upstream';
import type { MaterialFolderView } from '../../packages/contracts/src/materials';

type Agent = ReturnType<typeof request.agent>;
const root = '/api/v1/materials';
const origin = 'http://localhost:3000';
let fixture: Awaited<ReturnType<typeof testApplication>>;
let user: Agent;
let other: Agent;

async function headers(agent: Agent) {
  return {
    Origin: origin,
    'x-csrf-token': (await agent.get('/api/v1/auth/csrf')).body.csrfToken as string,
  };
}

beforeAll(async () => {
  fixture = await testApplication();
  const admin = request.agent(fixture.app.getHttpServer());
  const adminHeaders = await headers(admin);
  await admin
    .post('/api/v1/auth/setup')
    .set(adminHeaders)
    .send({ username: 'folder_admin', password: fixturePassword })
    .expect(201);
  user = request.agent(fixture.app.getHttpServer());
  other = request.agent(fixture.app.getHttpServer());
  for (const [agent, username] of [
    [user, 'folder_user'],
    [other, 'folder_other'],
  ] as const) {
    const registrationHeaders = await headers(agent);
    await agent
      .post('/api/v1/auth/register')
      .set(registrationHeaders)
      .send({ username, password: fixturePassword })
      .expect(201);
  }
});

afterAll(async () => {
  await fixture?.close();
});

it('保留原名、按名称和文件夹搜索，删除目录后保留图片', async () => {
  const initial = await user.get(`${root}/folders`).expect(200);
  const defaults = initial.body as MaterialFolderView[];
  expect(defaults.map(({ name }) => name)).toEqual(['客房', '餐饮', 'OTA差评']);
  const room = defaults[0]!;
  const file = Buffer.from(fixturePng, 'base64');
  const originalName = '湖景_双床房.png';
  const uploadHeaders = await headers(user);
  const named = (
    await user
      .post(root)
      .set(uploadHeaders)
      .field('folderId', room.id)
      .attach('file', file, { filename: originalName, contentType: 'image/png' })
      .expect(201)
  ).body;
  expect(named).toMatchObject({ name: originalName, folderId: room.id, source: 'UPLOAD' });
  const camera = (
    await user
      .post(root)
      .set(uploadHeaders)
      .attach('file', file, { filename: 'blob', contentType: 'image/png' })
      .expect(201)
  ).body;
  expect(camera).toMatchObject({
    name: expect.stringMatching(/^上传图片 \d{4}-\d{2}-\d{2}$/u),
    folderId: null,
    state: 'READY',
  });
  const custom = (
    await user.post(`${root}/folders`).set(uploadHeaders).send({ name: '大堂' }).expect(201)
  ).body;
  await user.post(`${root}/folders`).set(uploadHeaders).send({ name: ' 大堂 ' }).expect(409);
  await user
    .patch(`${root}/folder`)
    .set(uploadHeaders)
    .send({ ids: [named.id, camera.id], folderId: custom.id })
    .expect(200);

  for (const sort of ['createdAt', 'size']) {
    const result = await user
      .get(root)
      .query({ folder: custom.id, search: '_', source: 'UPLOAD', sort })
      .expect(200);
    expect(result.body).toMatchObject({ items: [{ id: named.id, name: originalName }], total: 1 });
  }
  const usage = (await user.get(`${root}/summary`).expect(200)).body.usedBytes;
  await user.delete(`${root}/folders/${custom.id}`).set(uploadHeaders).send({}).expect(200);
  await user.delete(`${root}/folders/${room.id}`).set(uploadHeaders).send({}).expect(200);
  const folders = (await user.get(`${root}/folders`).expect(200)).body as MaterialFolderView[];
  expect(folders.map(({ name }) => name)).toEqual(['餐饮', 'OTA差评']);
  const unfiled = await user.get(root).query({ folder: 'unfiled', sort: 'size' }).expect(200);
  expect(unfiled.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: named.id }),
      expect.objectContaining({ id: camera.id }),
    ]),
  );
  await user.get(`${root}/${camera.id}/download`).expect(200);
  expect((await user.get(`${root}/summary`).expect(200)).body.usedBytes).toBe(usage);
});

it('各账号的文件夹独立，越权移动整体回滚，数据库拒绝跨账号关系', async () => {
  const userFolders = (await user.get(`${root}/folders`).expect(200)).body as MaterialFolderView[];
  const otherFolders = (await other.get(`${root}/folders`).expect(200))
    .body as MaterialFolderView[];
  expect(otherFolders.map(({ name }) => name)).toEqual(['客房', '餐饮', 'OTA差评']);
  const [foreign] = userFolders;
  const [target] = otherFolders;
  expect(foreign!.id).not.toBe(target!.id);
  const userHeaders = await headers(user);
  const material = (
    await user
      .post(root)
      .set(userHeaders)
      .attach('file', Buffer.from(fixturePng, 'base64'), { filename: 'room.png' })
      .expect(201)
  ).body;
  const otherHeaders = await headers(other);
  const own = (
    await other
      .post(root)
      .set(otherHeaders)
      .field('name', '大堂标识.png')
      .attach('file', Buffer.from(fixturePng, 'base64'), { filename: 'upload.png' })
      .expect(201)
  ).body;
  expect(own.name).toBe('大堂标识.png');
  await other
    .patch(`${root}/folder`)
    .set(otherHeaders)
    .send({ ids: [own.id], folderId: foreign!.id })
    .expect(404);
  await other
    .patch(`${root}/folder`)
    .set(otherHeaders)
    .send({ ids: [own.id, material.id], folderId: target!.id })
    .expect(404);
  await other.delete(`${root}/folders/${foreign!.id}`).set(otherHeaders).send({}).expect(404);
  expect((await other.get(root).query({ folder: foreign!.id }).expect(200)).body.total).toBe(0);
  expect((await other.get(`${root}/${own.id}`).expect(200)).body.folderId).toBeNull();
  await expect(
    fixture.database.material.update({ where: { id: own.id }, data: { folderId: foreign!.id } }),
  ).rejects.toMatchObject({ code: 'P2003' });
});

it('待移动图片原归属变化时整批停止，按新归属确认后才能重试', async () => {
  const folders = (await user.get(`${root}/folders`).expect(200)).body as MaterialFolderView[];
  const dining = folders.find(({ name }) => name === '餐饮')!;
  const ota = folders.find(({ name }) => name === 'OTA差评')!;
  const writeHeaders = await headers(user);
  async function uploadUnfiled(name: string): Promise<string> {
    const response = await user
      .post(root)
      .set(writeHeaders)
      .attach('file', Buffer.from(fixturePng, 'base64'), { filename: name })
      .expect(201);
    expect(response.body.folderId).toBeNull();
    return response.body.id;
  }
  const changed = await uploadUnfiled('changed.png');
  const unfiled = await uploadUnfiled('unfiled.png');
  const ids = [changed, unfiled];
  const batch = {
    ids,
    folderId: dining.id,
    expectedFolderIds: { [changed]: null, [unfiled]: null },
  };

  await user
    .patch(`${root}/folder`)
    .set(writeHeaders)
    .send({ ...batch, expectedFolderIds: { [changed]: null } })
    .expect(400);
  await user
    .patch(`${root}/folder`)
    .set(writeHeaders)
    .send({ ids: [changed], folderId: ota.id, expectedFolderIds: { [changed]: null } })
    .expect(200);
  await user.patch(`${root}/folder`).set(writeHeaders).send(batch).expect(409);
  expect((await user.get(`${root}/${changed}`).expect(200)).body.folderId).toBe(ota.id);
  expect((await user.get(`${root}/${unfiled}`).expect(200)).body.folderId).toBeNull();
  await user
    .patch(`${root}/folder`)
    .set(writeHeaders)
    .send({ ...batch, expectedFolderIds: { ...batch.expectedFolderIds, [changed]: ota.id } })
    .expect(200, { ids, folderId: dining.id });
  for (const id of ids) {
    expect((await user.get(`${root}/${id}`).expect(200)).body.folderId).toBe(dining.id);
  }
});
