import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { testApplication, fixturePassword } from '../support/application';
import { visualDisclaimerMaxLength } from '../../packages/contracts/src/visual-factory';
import { serializeVisualDisclaimer } from '../../packages/contracts/src/visual-disclaimer';
import type {
  AdminVisualTemplate,
  VisualCatalog,
  VisualConfig,
  VisualForm,
  VisualSavedCard,
} from '../../packages/contracts/src/visual-factory';
type Agent = ReturnType<typeof request.agent>;

describe('视图工厂新建平台卡片与用户私有卡片', () => {
  let f: Awaited<ReturnType<typeof testApplication>>, admin: Agent, user: Agent, other: Agent;
  let ownerId = '',
    otherId = '',
    savedId = '';
  let form: VisualForm;
  const createdId = randomUUID();
  const config: VisualConfig = {
    name: '自建灯光修正',
    description: '调整房间灯光',
    prompt: '服务端卡片提示词，不向用户暴露',
    category: '客房',
    styles: ['自然通透'],
    defaultStyle: '自然通透',
    defaultModelId: null,
  };
  async function write(agent: Agent, path: string, body: object, status = 201, method = 'post') {
    const csrf = (await agent.get('/api/v1/auth/csrf')).body.csrfToken as string;
    const req =
      method === 'delete'
        ? agent.delete('/api/v1' + path)
        : method === 'patch'
          ? agent.patch('/api/v1' + path)
          : agent.post('/api/v1' + path);
    return (
      await req
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .send(body)
        .expect(status)
    ).body;
  }
  async function templates(): Promise<AdminVisualTemplate[]> {
    return (await admin.get('/api/v1/admin/visual-factory/templates').expect(200)).body;
  }
  beforeAll(async () => {
    f = await testApplication();
    admin = request.agent(f.app.getHttpServer());
    user = request.agent(f.app.getHttpServer());
    other = request.agent(f.app.getHttpServer());
    await write(admin, '/auth/setup', { username: 'cards_admin', password: fixturePassword });
    ownerId = (
      await write(user, '/auth/register', { username: 'cards_user', password: fixturePassword })
    ).user.id;
    otherId = (
      await write(other, '/auth/register', { username: 'cards_other', password: fixturePassword })
    ).user.id;
    const catalog = (await user.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    const t = catalog.templates.find((t) => t.key === 'free-general')!;
    form = {
      templateVersionId: t.versionId,
      modelId: '',
      description: '只属于我的酒店图片创作要求',
      style: t.defaultStyle,
      size: 'auto',
      headline: '',
      copy: '',
      instruction: '',
      materialIds: [randomUUID()],
    };
  });
  afterAll(async () => {
    await f?.close();
  });
  it('逐卡配置视频积分和富文本声明，关闭后只隐藏用户端声明', async () => {
    const path = '/admin/visual-factory/video-tools';
    const catalogPath = '/api/v1/visual-factory/video-tools';
    await request(f.app.getHttpServer()).get(catalogPath).expect(401);
    await user.get(`/api/v1${path}`).expect(403);
    const text = serializeVisualDisclaimer([
      { text: '实景核对', bold: true },
      { text: '\n第二行' },
    ]);
    const settings = {
      revision: 1,
      prices: { 5: '2.9', 10: '5.80', 15: null },
      disclaimer: { enabled: true, text },
    };
    await write(user, `${path}/prompt`, settings, 403, 'patch');
    await write(admin, `${path}/room`, settings, 400, 'patch');
    await write(
      admin,
      `${path}/prompt`,
      { ...settings, disclaimer: { enabled: true, text: ' ' } },
      400,
      'patch',
    );
    const saved = await write(admin, `${path}/prompt`, settings, 200, 'patch');
    expect(saved).toEqual({
      id: 'prompt',
      revision: 2,
      prices: { 5: '2.90', 10: '5.80' },
      promptTemplate: '',
      promptOptions: [],
      disclaimer: { enabled: true, text },
    });
    const visible = (await user.get(catalogPath).expect(200)).body;
    expect(visible).toEqual([
      {
        id: 'prompt',
        prices: saved.prices,
        disclaimer: text,
        settingsRevision: 2,
        promptOptions: [],
      },
      expect.objectContaining({ id: 'room', prices: {}, settingsRevision: 3 }),
      { id: 'highlights', prices: {}, settingsRevision: 1, promptOptions: [] },
    ]);
    await write(admin, `${path}/prompt`, settings, 409, 'patch');
    const disabled = await write(
      admin,
      `${path}/prompt`,
      { ...settings, revision: saved.revision, disclaimer: { enabled: false } },
      200,
      'patch',
    );
    expect(disabled.disclaimer).toEqual({ enabled: false, text });
    expect((await user.get(catalogPath).expect(200)).body[0]).toEqual({
      id: 'prompt',
      prices: saved.prices,
      settingsRevision: 3,
      promptOptions: [],
    });
  });

  it('只有管理员能创建，草稿不出现在公共目录，发布并启用后生效且不泄露提示词', async () => {
    const body = { id: createdId, scene: 'room', config };
    await write(user, '/admin/visual-factory/templates', body, 403);
    const created = (
      (await write(admin, '/admin/visual-factory/templates', body)) as AdminVisualTemplate[]
    ).find((t) => t.id === createdId)!;
    expect(created.enabled).toBe(false);
    expect(created.published).toBeNull();
    const expectedConfig = { ...config };
    delete expectedConfig.styles;
    delete expectedConfig.defaultStyle;
    expect(created.draft).toEqual({ ...expectedConfig, allowBatch: false, options: [] });
    await write(
      admin,
      '/admin/visual-factory/templates/' + createdId,
      { revision: created.revision, enabled: true, sort: created.sort },
      409,
      'patch',
    );
    let catalog = (await user.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    expect(catalog.templates.some((t) => t.id === createdId)).toBe(false);
    await write(
      admin,
      '/admin/visual-factory/templates/' + createdId + '/publish',
      { revision: created.revision },
      409,
    );
    const png = await sharp({
      create: { width: 700, height: 500, channels: 3, background: '#b0b8a0' },
    })
      .png()
      .toBuffer();
    for (const slot of ['before', 'after']) {
      const head = (await templates()).find((t) => t.id === createdId)!;
      const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken as string;
      await admin
        .post('/api/v1/admin/visual-factory/templates/' + createdId + '/covers/' + slot)
        .set('Origin', 'http://localhost:3000')
        .set('x-csrf-token', csrf)
        .field('revision', String(head.revision))
        .attach('file', png, 'cover.png')
        .expect(201);
      if (slot === 'before')
        await write(
          admin,
          '/admin/visual-factory/templates/' + createdId + '/publish',
          { revision: (await templates()).find((t) => t.id === createdId)!.revision },
          409,
        );
    }
    await write(admin, '/admin/visual-factory/templates/' + createdId + '/publish', {
      revision: (await templates()).find((t) => t.id === createdId)!.revision,
    });
    await write(
      admin,
      '/admin/visual-factory/templates',
      { ...body, id: randomUUID(), scene: 'free' },
      400,
    );
    expect((await templates()).some((t) => t.scene === 'free')).toBe(false);
    const published = (await templates()).find((t) => t.id === createdId)!;
    await write(
      admin,
      '/admin/visual-factory/templates/' + createdId,
      { revision: published.revision, sort: published.sort, enabled: true },
      200,
      'patch',
    );
    catalog = (await user.get('/api/v1/visual-factory/templates').expect(200)).body;
    expect(catalog.templates.find((t) => t.id === createdId)).toMatchObject({
      name: config.name,
      category: '客房',
    });
    expect(JSON.stringify(catalog)).not.toContain(config.prompt);
    const active = (await templates()).find((t) => t.id === createdId)!;
    const csrf = (await admin.get('/api/v1/auth/csrf')).body.csrfToken as string;
    await admin
      .delete('/api/v1/admin/visual-factory/templates/' + createdId + '/covers/before')
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .query({ revision: active.revision })
      .send({})
      .expect(409);
    await write(admin, '/admin/visual-factory/templates', body, 409);
  });
  it('管理员独立保存声明，开启必须有正文，关闭保留正文且从目录移除', async () => {
    const path = `/admin/visual-factory/templates/${createdId}`;
    const adminCard = async () => (await templates()).find((t) => t.id === createdId)!;
    const catalog = async () =>
      (await user.get('/api/v1/visual-factory/templates').expect(200)).body as VisualCatalog;
    const before = await adminCard();
    expect(before.disclaimer).toEqual({ enabled: false, text: '' });
    expect((await catalog()).templates.find((t) => t.id === createdId)).not.toHaveProperty(
      'disclaimer',
    );
    await write(admin, path + '/versions', { revision: before.revision, config });
    const withDraft = await adminCard();
    const disclaimer = {
      enabled: true,
      text: serializeVisualDisclaimer([
        { text: '重要提醒', bold: true },
        { text: '\n\n请检查画面细节。' },
      ]),
    };
    const revision = withDraft.revision;
    await write(user, path + '/disclaimer', { revision, disclaimer }, 403, 'patch');
    for (const text of [' \t\n　 ', '字'.repeat(visualDisclaimerMaxLength + 1)]) {
      await write(
        admin,
        path + '/disclaimer',
        { revision, disclaimer: { enabled: true, text } },
        400,
        'patch',
      );
    }
    await write(admin, path + '/disclaimer', { revision, disclaimer }, 200, 'patch');
    const updated = await adminCard();
    expect(updated).toMatchObject({
      disclaimer,
      draft: withDraft.draft,
      published: withDraft.published,
      revision: revision + 1,
    });
    const emptyBody = await write(
      admin,
      path + '/disclaimer',
      { revision: updated.revision, disclaimer: { enabled: true, text: '' } },
      400,
      'patch',
    );
    expect(emptyBody.message).toBe('启用免责说明时，请填写声明正文');
    const active = await catalog();
    expect(active.templates.find((t) => t.id === createdId)?.disclaimer).toBe(disclaimer.text);
    expect(active.templates.find((t) => t.key === 'room-bedding')).not.toHaveProperty('disclaimer');
    const disabled = { enabled: false, text: '' };
    await write(admin, path + '/disclaimer', { revision, disclaimer: disabled }, 409, 'patch');
    await write(
      admin,
      path + '/disclaimer',
      { revision: updated.revision, disclaimer: disabled },
      200,
      'patch',
    );
    expect((await adminCard()).disclaimer).toEqual({ ...disclaimer, enabled: false });
    expect((await catalog()).templates.find((t) => t.id === createdId)).not.toHaveProperty(
      'disclaimer',
    );
  });
  it('私有卡片加密保存且不带参考图片，其他用户与管理员看不到，也不会触发生图或收费', async () => {
    const cards = (await write(user, '/visual-factory/cards', {
      name: '我的周末海报',
      form,
    })) as VisualSavedCard[];
    expect(cards).toHaveLength(1);
    savedId = cards[0]!.id;
    expect(cards[0]!.form).toMatchObject({
      description: form.description,
      materialIds: [],
      instruction: '',
    });
    expect((await other.get('/api/v1/visual-factory/cards').expect(200)).body).toEqual([]);
    expect((await admin.get('/api/v1/visual-factory/cards').expect(200)).body).toEqual([]);
    const row = await f.database.visualSavedCard.findUniqueOrThrow({ where: { id: savedId } });
    expect(row.userId).toBe(ownerId);
    expect(row.encryptedForm).not.toContain(form.description);
    expect(await f.database.aiRequest.count()).toBe(0);
    expect(await f.database.creditLedger.count({ where: { kind: 'SETTLE' } })).toBe(0);
    await write(other, '/visual-factory/cards/' + savedId, {}, 404, 'delete');
    expect(await f.database.visualSavedCard.count({ where: { id: savedId } })).toBe(1);
  });
  it('数据库阻止更换私有卡片归属以及引用非自由创作模板', async () => {
    await expect(
      f.database.visualSavedCard.update({ where: { id: savedId }, data: { userId: otherId } }),
    ).rejects.toThrow();
    const catalog = (await user.get('/api/v1/visual-factory/templates').expect(200))
      .body as VisualCatalog;
    const room = catalog.templates.find((t) => t.key === 'room-daylight')!;
    await expect(
      f.database.visualSavedCard.create({
        data: {
          id: randomUUID(),
          userId: ownerId,
          templateVersionId: room.versionId,
          name: '非法卡片',
          encryptedForm: 'test',
        },
      }),
    ).rejects.toThrow();
    await write(
      user,
      '/visual-factory/cards',
      { name: '空描述', form: { ...form, description: '' } },
      400,
    );
    await write(
      user,
      '/visual-factory/cards',
      { name: '错误用途', form: { ...form, templateVersionId: room.versionId } },
      409,
    );
  });
  it('卡片名称和创作描述分别必填，空白不能保存', async () => {
    for (const name of ['', '   ']) {
      expect((await write(user, '/visual-factory/cards', { name, form }, 400)).message).toBe(
        '请填写卡片名称',
      );
    }
    for (const description of ['', '   ']) {
      expect(
        (
          await write(
            user,
            '/visual-factory/cards',
            {
              name: '我的卡片',
              form: { ...form, description },
            },
            400,
          )
        ).message,
      ).toBe('请填写创作描述');
    }
    expect(await f.database.visualSavedCard.count()).toBe(1);
  });
  it('更新原卡片不另建、不收费，隔离其他用户并拒绝过期版本', async () => {
    const path = '/visual-factory/cards/' + savedId;
    const body = { revision: 1, form: { ...form, description: '修改后的庭院清晨要求' } };
    await write(other, path, body, 404, 'patch');
    await write(admin, path, body, 404, 'patch');
    expect(
      (await write(user, path, { ...body, form: { ...form, description: ' ' } }, 400, 'patch'))
        .message,
    ).toBe('请填写创作描述');
    const before = await f.database.visualSavedCard.findUniqueOrThrow({ where: { id: savedId } });
    const cards = (await write(user, path, body, 200, 'patch')) as VisualSavedCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      id: savedId,
      name: before.name,
      revision: 2,
      form: { description: body.form.description, materialIds: [], instruction: '' },
    });
    await write(user, path, body, 409, 'patch');
    const after = await f.database.visualSavedCard.findUniqueOrThrow({ where: { id: savedId } });
    expect(after.templateVersionId).toBe(before.templateVersionId);
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.encryptedForm).not.toContain(body.form.description);
    expect(await f.database.aiRequest.count()).toBe(0);
    expect(await f.database.creditLedger.count({ where: { kind: 'SETTLE' } })).toBe(0);
    expect(
      await f.database.auditLog.count({
        where: { action: 'visual.card.updated', targetId: savedId },
      }),
    ).toBe(1);
    form = body.form;
  });
  it('同时更新同一卡片时仅一份修订生效，不会覆盖先保存的内容', async () => {
    const csrf = (await user.get('/api/v1/auth/csrf')).body.csrfToken as string;
    const results = await Promise.all(
      ['清晨的庭院', '傍晚的庭院'].map((description) =>
        user
          .patch('/api/v1/visual-factory/cards/' + savedId)
          .set('Origin', 'http://localhost:3000')
          .set('x-csrf-token', csrf)
          .send({ revision: 2, form: { ...form, description } }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const accepted = results.find((r) => r.status === 200)!.body as VisualSavedCard[];
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({ id: savedId, revision: 3 });
    form = accepted[0]!.form;
    const stored = (await user.get('/api/v1/visual-factory/cards').expect(200))
      .body as VisualSavedCard[];
    expect(stored[0]!.form.description).toBe(form.description);
    expect(
      await f.database.auditLog.count({
        where: { action: 'visual.card.updated', targetId: savedId },
      }),
    ).toBe(2);
    expect(await f.database.aiRequest.count()).toBe(0);
    expect(await f.database.creditLedger.count({ where: { kind: 'SETTLE' } })).toBe(0);
  });
  it('复用时采用当前已发布自由模板，删除私有卡片不影响平台模板或历史版本', async () => {
    const free = await f.database.visualTemplate.findUniqueOrThrow({
      where: { key: 'free-general' },
      include: { currentVersion: true },
    });
    // 自由创作底层模板不属于后台卡片清单；模拟后续系统版本升级。
    const live = free.currentVersion!;
    const config = live.config as unknown as VisualConfig;
    const fresh = await f.database.visualTemplateVersion.create({
      data: {
        templateId: free.id,
        version: 2,
        config: { ...config, styles: ['新风格'], defaultStyle: '新风格' },
      },
    });
    await f.database.visualTemplate.update({
      where: { id: free.id },
      data: { currentVersionId: fresh.id, revision: { increment: 1 } },
    });
    const cards = (await user.get('/api/v1/visual-factory/cards').expect(200))
      .body as VisualSavedCard[];
    expect(cards[0]!.form.templateVersionId).toBe(fresh.id);
    expect(cards[0]!.form.style).toBeUndefined();
    expect(cards[0]!.form.description).toBe(form.description);
    const updated = (await write(
      user,
      '/visual-factory/cards/' + savedId,
      {
        revision: cards[0]!.revision,
        form: { ...cards[0]!.form, description: '模板升级后仍可更新原卡片' },
      },
      200,
      'patch',
    )) as VisualSavedCard[];
    expect(updated).toHaveLength(1);
    expect(updated[0]!.form.description).toBe('模板升级后仍可更新原卡片');
    expect(
      (await f.database.visualSavedCard.findUniqueOrThrow({ where: { id: savedId } }))
        .templateVersionId,
    ).toBe(live.id);
    expect(await write(user, '/visual-factory/cards/' + savedId, {}, 200, 'delete')).toEqual([]);
    expect(await f.database.visualTemplateVersion.count({ where: { templateId: free.id } })).toBe(
      2,
    );
  });
});
