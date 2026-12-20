import sharp from 'sharp';
import { Workbook } from 'exceljs';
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
    await guest.get(publicPath + '/categories').expect(200, []);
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
            retailUnit: product.retailUnit,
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

  it('拒绝超过图片数量上限、无效格式及未经授权的图片引用', async () => {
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

  it('批量处理多于五款商品，展示已上架品类和独立封面，同品类只允许一家上架', async () => {
    const category = 'daily-essentials';
    const data = {
      ...supplier,
      published: true,
      products: Array.from({ length: 7 }, (_, index) => ({
        ...product,
        name: `样品 ${index + 1}`,
        category: index === 6 ? 'food-drink' : category,
        series: index % 2 ? '清新系列' : '',
        images: [index],
      })),
      categoryCovers: [{ category, image: 7 }],
    };
    const created = await save(
      admin,
      data,
      Array.from({ length: 8 }, () => photo),
    );
    expect(created.status).toBe(200);
    const { id } = created.body as { id: string };
    const { categoryCovers } = (await admin.get(`${adminPath}/${id}`).expect(200)).body as {
      categoryCovers: { id: string }[];
    };
    const cover = categoryCovers[0]!;
    await guest.get(publicPath + '/categories').expect(200, [
      { key: category, supplierName: supplier.name, coverImageId: cover.id },
      { key: 'food-drink', supplierName: supplier.name, coverImageId: null },
    ]);
    await guest
      .get(publicPath + `/category-covers/${cover.id}`)
      .expect('Content-Type', 'image/webp')
      .expect(200);
    await guest.get(publicPath + '/categories/bedding').expect(404);
    const listing = await guest.get(publicPath + `/categories/${category}`).expect(200);
    expect(listing.body.products).toHaveLength(6);
    expect(listing.body.products[1]).toMatchObject({
      name: '样品 2',
      series: '清新系列',
      retailUnit: product.retailUnit,
    });
    expect(listing.body.products[0].coverImageId).not.toBe(cover.id);
    expect(listing.body.products[0]).not.toHaveProperty('supplyPrice');
    expect(listing.body.products[0]).not.toHaveProperty('retailPrice');
    const pricePath = userPath + `/categories/${category}`;
    await guest.get(pricePath).expect(401);
    const priced = await user
      .get(pricePath)
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(priced.body.products[0]).toEqual({
      ...listing.body.products[0],
      retailPrice: product.retailPrice,
    });
    await guest
      .get(publicPath + '/categories')
      .query({ q: '清新系列' })
      .expect(200, [{ key: category, supplierName: supplier.name, coverImageId: cover.id }]);
    const detail = await user
      .get(userPath + `/${id}`)
      .query({ category })
      .expect(200);
    expect(detail.body.products).toHaveLength(6);
    const firstProduct = listing.body.products[0];
    const singleProduct = await user
      .get(userPath + `/${id}`)
      .query({ category, product: firstProduct.id })
      .expect(200);
    expect(singleProduct.body.products).toMatchObject([
      { id: firstProduct.id, name: '样品 1', supplyPrice: '86.50' },
    ]);
    await user
      .get(userPath + `/${id}`)
      .query({ category: 'food-drink', product: firstProduct.id })
      .expect(404);
    const contact = await user
      .get(userPath + `/${id}`)
      .query({ category, view: 'contact' })
      .expect(200);
    expect(contact.body).toMatchObject({ contactPhone: supplier.contactPhone, products: [] });

    const competing = await save(
      admin,
      {
        ...supplier,
        name: '候选供应商',
        products: [{ ...product, category, images: [0] }],
      },
      [photo],
    );
    expect(competing.status).toBe(200);
    const { id: competitorId } = competing.body as { id: string };
    expect((await visibility(competitorId, 1, true)).status).toBe(409);
    expect((await visibility(id, 1, false)).status).toBe(200);
    await user.get(pricePath).expect(404);
    await guest.get(publicPath + `/category-covers/${cover.id}`).expect(404);
    await guest.get(publicPath + '/categories').expect(200, []);
    expect((await visibility(competitorId, 1, true)).status).toBe(200);
    await guest
      .get(publicPath + '/categories')
      .expect(200, [{ key: category, supplierName: '候选供应商', coverImageId: null }]);
    await expect(
      fixture.database.hotelSupplyProduct.updateMany({
        where: { supplierId: id, position: 6 },
        data: { category: 'undefined-category' },
      }),
    ).rejects.toThrow();
  });

  it('管理员下载固定模板并回填公司、系列、数字字段和嵌入图片', async () => {
    await user.get(adminPath + '/template').expect(403);
    const template = await admin
      .get(adminPath + '/template')
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(Uint8Array.from(template.body as Buffer).buffer);
    const company = workbook.getWorksheet('供应商')!;
    const products = workbook.getWorksheet('产品')!;
    company.getRow(2).values = ['表格供应商', '负责人', '0123-456789', '', '可寄样；支持混批'];
    products.getRow(2).values = [
      '日用品',
      '洗护系列',
      '洗发液',
      '400 ml',
      9.5,
      '瓶',
      15,
      '瓶',
      2,
      '箱',
    ];
    products.addImage(
      workbook.addImage({
        base64: `data:image/png;base64,${photo.toString('base64')}`,
        extension: 'png',
      }),
      {
        tl: { col: 10, row: 1 },
        ext: { width: 80, height: 54 },
      },
    );
    async function upload(client: Client, contents: Buffer) {
      const token = await csrf(client);
      return client
        .post(adminPath + '/import')
        .set('Origin', origin)
        .set('x-csrf-token', token)
        .attach('file', contents, 'suppliers.xlsx');
    }
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    expect((await upload(user, bytes)).status).toBe(403);
    const imported = await upload(admin, bytes);
    expect(imported.status).toBe(200);
    expect(imported.body).toMatchObject({
      supplier: { name: '表格供应商', contactPhone: '0123-456789', terms: ['可寄样', '支持混批'] },
      products: [
        {
          name: '洗发液',
          category: 'daily-essentials',
          series: '洗护系列',
          supplyPrice: '9.5',
          minimum: '2',
          photos: [{ data: photo.toString('base64') }],
        },
      ],
    });
    products.getCell('A2').value = '不存在的品类';
    const invalid = await upload(admin, Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toContain('第 2 行');
  });
});
