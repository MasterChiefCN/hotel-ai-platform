import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixturePassword, testApplication } from '../support/application';

type Client = ReturnType<typeof request.agent>;
const origin = 'http://localhost:3000';
const api = '/api/v1';
const publicPath = api + '/public/hotel-suppliers';
const userPath = api + '/hotel-suppliers';
const adminPath = api + '/admin/hotel-suppliers';
const product = {
  name: '酒店旅行洗护套装',
  spec: '40 份/箱',
  supplyPrice: '86.50',
  supplyUnit: '箱',
  retailPrice: '2.90',
  retailUnit: '份',
  minimum: '4',
  minimumUnit: '箱',
  images: [0, 1] as (number | string)[],
};
const supplier = {
  name: '示例客用品公司',
  revision: 0,
  contactName: '验收联系人',
  contactPhone: '400-123-4567',
  categories: ['洗护套装', '其他自定义品类'],
  terms: ['支持直发酒店', '可混批包材'],
  partners: '示例酒店',
  notes: '交期详情询问联系人。',
  products: [product],
};

async function csrf(client: Client) {
  return ((await client.get(api + '/auth/csrf').expect(200)).body as { csrfToken: string })
    .csrfToken;
}

async function save(client: Client, data: object, photos: Buffer[]) {
  const token = await csrf(client);
  let upload = client
    .post(adminPath + '/save')
    .set('Origin', origin)
    .set('x-csrf-token', token)
    .field('data', JSON.stringify(data));
  for (const [i, bytes] of photos.entries()) {
    upload = upload.attach('files', bytes, {
      filename: `photo-${i}.png`,
      contentType: 'image/png',
    });
  }
  return upload;
}

describe('酒店用品供应商', () => {
  let fixture: Awaited<ReturnType<typeof testApplication>>;
  let admin: Client;
  let user: Client;
  let guest: Client;
  let photo: Buffer;

  beforeAll(async () => {
    fixture = await testApplication();
    const server = fixture.app.getHttpServer();
    admin = request.agent(server);
    user = request.agent(server);
    guest = request.agent(server);
    const adminToken = await csrf(admin);
    await admin
      .post(api + '/auth/setup')
      .set('Origin', origin)
      .set('x-csrf-token', adminToken)
      .send({ username: 'supplier_admin', password: fixturePassword })
      .expect(201);
    const userToken = await csrf(user);
    await user
      .post(api + '/auth/register')
      .set('Origin', origin)
      .set('x-csrf-token', userToken)
      .send({ username: 'supplier_user', password: fixturePassword })
      .expect(201);
    photo = await sharp({
      create: { width: 42, height: 32, channels: 3, background: '#dbd6c8' },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    await fixture?.close();
  });

  async function visibility(id: string, revision: number, published: boolean) {
    const token = await csrf(admin);
    return admin
      .patch(`${adminPath}/${id}/visibility`)
      .set('Origin', origin)
      .set('x-csrf-token', token)
      .send({ revision, published });
  }

  it('购买用户登录后才能取详情和完整图集，管理员可上下架', async () => {
    await guest.get(adminPath).expect(401);
    await user.get(adminPath).expect(403);
    expect((await save(user, supplier, [photo, photo])).status).toBe(403);

    const created = await save(admin, supplier, [photo, photo]);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ revision: 1, published: false });
    const { id } = created.body as { id: string };
    const { products } = (await admin.get(`${adminPath}/${id}`).expect(200)).body as {
      products: { id: string; imageIds: [string, string] }[];
    };
    const [cover, extra] = products[0]!.imageIds;

    await guest.get(publicPath).expect(200, { items: [], total: 0 });
    await guest.get(`${userPath}/${id}`).expect(401);
    await guest.get(`${publicPath}/images/${cover}`).expect(404);
    await user.get(`${userPath}/${id}`).expect(404);
    await admin.get(`${adminPath}/images/${cover}`).expect(200);

    expect((await visibility(id, 1, true)).status).toBe(200);
    expect((await visibility(id, 1, false)).status).toBe(409);
    await guest.get(publicPath + '/categories').expect(404);
    await guest
      .get(publicPath)
      .query({ q: '洗护' })
      .expect(200, {
        total: 1,
        items: [
          {
            id: products[0]!.id,
            supplierId: id,
            name: product.name,
            retailPrice: '2.90',
            retailUnit: '份',
            coverImageId: cover,
          },
        ],
      });
    await guest.get(`${publicPath}/${id}`).expect(404);
    await guest.get(`${userPath}/${id}`).expect(401);
    await guest.get(`${userPath}/images/${extra}`).expect(401);
    await guest.get(`${publicPath}/images/${extra}`).expect(404);
    await guest
      .get(`${publicPath}/images/${cover}`)
      .expect('Content-Type', 'image/webp')
      .expect(200);

    const detail = await user
      .get(`${userPath}/${id}`)
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(detail.body).toMatchObject({
      name: supplier.name,
      contactName: supplier.contactName,
      contactPhone: supplier.contactPhone,
      partners: supplier.partners,
      notes: supplier.notes,
      terms: supplier.terms,
      categories: supplier.categories,
      products: [
        {
          supplyPrice: '86.50',
          supplyUnit: '箱',
          minimum: '4',
          minimumUnit: '箱',
          imageIds: [cover, extra],
        },
      ],
    });
    await user.get(`${userPath}/images/${extra}`).expect(200);

    const edited = await save(
      admin,
      {
        ...supplier,
        id,
        revision: 2,
        products: [
          { ...product, id: products[0]!.id, supplyUnit: '周转箱', images: [extra, cover] },
        ],
      },
      [],
    );
    expect(edited.status).toBe(200);
    await guest.get(`${publicPath}/images/${cover}`).expect(404);
    await guest.get(`${publicPath}/images/${extra}`).expect(200);

    expect((await visibility(id, 3, false)).status).toBe(200);
    await guest.get(publicPath).expect(200, { items: [], total: 0 });
    await guest.get(`${publicPath}/images/${extra}`).expect(404);
    await user.get(`${userPath}/images/${extra}`).expect(404);
    await user.get(`${userPath}/${id}`).expect(404);
    await admin.get(`${adminPath}/${id}`).expect(200);
  });

  it('拒绝超过商品或图片数量上限、无效格式及未经授权的图片引用', async () => {
    expect((await save(admin, { ...supplier, products: Array(6).fill(product) }, [])).status).toBe(
      400,
    );
    expect(
      (
        await save(
          admin,
          {
            ...supplier,
            products: [{ ...product, images: [0, 1, 2, 3] }],
          },
          [photo, photo, photo, photo],
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await save(
          admin,
          {
            ...supplier,
            products: [{ ...product, images: [0] }],
          },
          [Buffer.from('not an image')],
        )
      ).status,
    ).toBe(400);

    const first = await fixture.database.hotelSupplyImage.findFirstOrThrow();
    expect(
      (
        await save(
          admin,
          {
            ...supplier,
            products: [{ ...product, images: [first.id] }],
          },
          [],
        )
      ).status,
    ).toBe(400);
    expect(await fixture.database.hotelSupplier.count()).toBe(1);
    await expect(
      fixture.database.hotelSupplyImage.update({
        where: { id: first.id },
        data: { position: 3 },
      }),
    ).rejects.toThrow();
  });

  it('保存资料和上架状态同一事务生效', async () => {
    const entry = {
      ...supplier,
      published: true,
      products: [{ ...product, name: '保存即上架示例', images: [0] }],
    };
    const created = await save(admin, entry, [photo]);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ published: true, revision: 1 });
    const { id } = created.body as { id: string };
    const detail = await admin.get(`${adminPath}/${id}`).expect(200);
    const [current] = detail.body.products as { id: string; imageIds: string[] }[];
    const { id: productId, imageIds } = current!;
    const hidden = { ...entry, id, revision: 1, published: false };

    const invalid = await save(
      admin,
      {
        ...hidden,
        products: [{ ...entry.products[0]!, id, images: imageIds }],
      },
      [],
    );
    expect(invalid.status).toBe(400);
    await user.get(`${userPath}/${id}`).expect(200);
    await guest
      .get(publicPath)
      .query({ q: '保存即上架示例' })
      .expect(({ body }) => {
        expect(body.total).toBe(1);
      });

    const updated = await save(
      admin,
      {
        ...hidden,
        products: [{ ...entry.products[0]!, id: productId, images: imageIds }],
      },
      [],
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ published: false, revision: 2 });
    await user.get(`${userPath}/${id}`).expect(404);
    await guest.get(publicPath).query({ q: '保存即上架示例' }).expect(200, { items: [], total: 0 });
  });
});
