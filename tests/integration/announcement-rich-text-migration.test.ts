import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { announcementDocument } from '../../packages/contracts/src/announcements';

it('富文本迁移保留旧内容、展示状态和图片引用，数据库同时保护两栏目正文结构', async () => {
  const db = await PGlite.create();
  const systemId = '00000000-0000-4000-8000-000000000001';
  const otaId = '00000000-0000-4000-8000-000000000002';
  const assetId = '00000000-0000-4000-8000-000000000003';
  const legacy = [
    { type: 'text', text: '第一段\n<b>文字</b>' },
    { type: 'image', assetId, caption: '原图说明' },
    { type: 'text', text: '' },
  ];
  try {
    for (const migration of [
      '202610240001_announcements',
      '202611090001_ota_platform_information',
      '202611090005_announcement_images',
    ])
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8'));
    await db.query(
      'INSERT INTO "Announcement" (id,title,content,published,pinned,"updatedAt") VALUES ($1,\'旧系统公告\',$2,false,true,now())',
      [systemId, '保留系统公告\n原始换行'],
    );
    await db.query(
      "INSERT INTO \"Announcement\" (id,title,content,body,channel,platform,\"updatedAt\") VALUES ($1,'旧平台信息','原摘要',$2,'OTA','ctrip',now())",
      [otaId, JSON.stringify(legacy)],
    );
    await db.query(
      "INSERT INTO \"AnnouncementAsset\" (id,\"storageDriver\",bucket,region,\"objectKey\",\"contentType\",\"sizeBytes\",state) VALUES ($1,'cos','original-bucket','original-region','original-image.png','image/png',100,'READY')",
      [assetId],
    );
    await db.query('INSERT INTO "AnnouncementImage" VALUES ($1,$2)', [otaId, assetId]);
    const refs = (await db.query('SELECT * FROM "AnnouncementImage"')).rows;
    const assets = (await db.query('SELECT * FROM "AnnouncementAsset"')).rows;
    await db.exec(
      await readFile('prisma/migrations/202611090006_announcement_rich_text/migration.sql', 'utf8'),
    );
    expect(
      (
        await db.query('SELECT body,content,published,pinned FROM "Announcement" WHERE id=$1', [
          systemId,
        ])
      ).rows,
    ).toEqual([
      {
        body: announcementDocument(null, '保留系统公告\n原始换行'),
        content: '保留系统公告\n原始换行',
        published: false,
        pinned: true,
      },
    ]);
    expect((await db.query('SELECT body FROM "Announcement" WHERE id=$1', [otaId])).rows).toEqual([
      { body: announcementDocument(legacy) },
    ]);
    expect((await db.query('SELECT * FROM "AnnouncementImage"')).rows).toEqual(refs);
    expect((await db.query('SELECT * FROM "AnnouncementAsset"')).rows).toEqual(assets);
    const image = {
      type: 'image',
      attrs: { assetId, width: 50, align: 'center', caption: '新说明', alt: '替代文字' },
    };
    const valid = {
      schemaVersion: 1,
      doc: { type: 'doc', content: [{ type: 'blockquote', content: [image] }] },
    };
    await db.query('UPDATE "Announcement" SET body=$1 WHERE id=$2', [
      JSON.stringify(valid),
      systemId,
    ]);
    await db.query('INSERT INTO "AnnouncementImage" VALUES ($1,$2)', [systemId, assetId]);
    const invalid = [
      legacy,
      {},
      { schemaVersion: 2, doc: valid.doc },
      { schemaVersion: 1, doc: {} },
      { ...valid, doc: { type: 'doc', content: [{ type: 'text', text: '顶层不能是文本' }] } },
      { ...valid, doc: { type: 'doc', content: [{ type: 'paragraph', content: [image] }] } },
      {
        ...valid,
        doc: {
          type: 'doc',
          content: [{ ...image, attrs: { ...image.attrs, src: 'https://external/image.png' } }],
        },
      },
      {
        ...valid,
        doc: { type: 'doc', content: [{ ...image, attrs: { ...image.attrs, width: null } }] },
      },
      {
        ...valid,
        doc: { type: 'doc', content: [{ ...image, attrs: { ...image.attrs, width: 101 } }] },
      },
      {
        ...valid,
        doc: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: '文字',
                  marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                },
              ],
            },
          ],
        },
      },
      {
        ...valid,
        doc: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '字'.repeat(5001) }] }],
        },
      },
      { ...valid, doc: { type: 'doc', content: Array(21).fill(image) } },
      { ...valid, doc: { type: 'doc', content: [{ type: 'paragraph' }] } },
    ];
    for (const value of invalid)
      await expect(
        db.query('UPDATE "Announcement" SET body=$1 WHERE id=$2', [
          JSON.stringify(value),
          systemId,
        ]),
      ).rejects.toThrow();
    await db.exec("SET search_path = ''");
    await db.query('UPDATE public."Announcement" SET body=$1 WHERE id=$2', [
      JSON.stringify(valid),
      systemId,
    ]);
    await db.query('DELETE FROM public."AnnouncementImage" WHERE "announcementId"=$1', [systemId]);
    await db.query('INSERT INTO public."AnnouncementImage" VALUES ($1,$2)', [systemId, assetId]);
    await db.exec('SET search_path = public');
    await db.query('DELETE FROM "AnnouncementImage" WHERE "announcementId"=$1', [systemId]);
    await db.query('UPDATE "AnnouncementAsset" SET state=\'FAILED\' WHERE id=$1', [assetId]);
    await expect(
      db.query('INSERT INTO "AnnouncementImage" VALUES ($1,$2)', [systemId, assetId]),
    ).rejects.toThrow();
    await db.query('UPDATE "AnnouncementAsset" SET state=\'READY\' WHERE id=$1', [assetId]);
    await db.query('INSERT INTO "AnnouncementImage" VALUES ($1,$2)', [systemId, assetId]);
    await expect(
      db.query('DELETE FROM "AnnouncementAsset" WHERE id=$1', [assetId]),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 30000);
