import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

it('图文迁移保留旧公告，数据库约束正文结构、图片就绪状态和引用删除关系', async () => {
  const db = await PGlite.create();
  const id = '00000000-0000-4000-8000-000000000001';
  const image = '00000000-0000-4000-8000-000000000002';
  try {
    for (const migration of ['202610240001_announcements', '202611090001_ota_platform_information'])
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8'));
    await db.query(
      'INSERT INTO "Announcement" (id,title,content,"updatedAt") VALUES ($1,\'旧公告\',$2,now())',
      [id, '原始文本\n保留换行'],
    );
    await db.exec(
      await readFile('prisma/migrations/202611090005_announcement_images/migration.sql', 'utf8'),
    );
    expect(
      (await db.query('SELECT content,body FROM "Announcement" WHERE id=$1', [id])).rows,
    ).toEqual([{ content: '原始文本\n保留换行', body: null }]);
    const blocks = [
      { type: 'text', text: '第一段' },
      { type: 'image', assetId: image, caption: '图片说明' },
    ];
    await expect(
      db.query('UPDATE "Announcement" SET body=$1 WHERE id=$2', [JSON.stringify(blocks), id]),
    ).rejects.toThrow();
    await db.query("UPDATE \"Announcement\" SET channel='OTA',platform='all',body=$1 WHERE id=$2", [
      JSON.stringify(blocks),
      id,
    ]);
    for (const invalid of [
      [],
      [{ type: 'text', text: ' ' }],
      [{ type: 'html', html: '<script>' }],
      [{ type: 'image', assetId: 'not-uuid', caption: '' }],
      [{ type: 'image', assetId: image, caption: '', src: 'https://example.com' }],
      [{ type: 'text', text: '字'.repeat(5001) }],
      Array.from({ length: 21 }, () => blocks[1]),
    ])
      await expect(
        db.query('UPDATE "Announcement" SET body=$1 WHERE id=$2', [JSON.stringify(invalid), id]),
      ).rejects.toThrow();
    await db.query(
      'INSERT INTO "AnnouncementAsset" (id,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes") VALUES ($1,\'local\',\'local\',\'local\',\'image.png\',\'image/png\',100)',
      [image],
    );
    await expect(
      db.query('INSERT INTO "AnnouncementImage" VALUES ($1,$2)', [id, image]),
    ).rejects.toThrow();
    await db.query('UPDATE "AnnouncementAsset" SET state=\'READY\' WHERE id=$1', [image]);
    await db.exec("SET search_path = ''");
    await db.query('INSERT INTO public."AnnouncementImage" VALUES ($1,$2)', [id, image]);
    await db.exec('SET search_path = public');
    await expect(
      db.query('DELETE FROM "AnnouncementAsset" WHERE id=$1', [image]),
    ).rejects.toThrow();
    await db.query('DELETE FROM "Announcement" WHERE id=$1', [id]);
    expect((await db.query('SELECT * FROM "AnnouncementImage"')).rows).toHaveLength(0);
    await db.query('DELETE FROM "AnnouncementAsset" WHERE id=$1', [image]);
  } finally {
    await db.close();
  }
}, 30000);
