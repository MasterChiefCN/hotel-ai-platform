import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

it('OTA信息迁移将旧公告归入SYSTEM，保留正文、发布和展示窗口，不自动生成OTA内容', async () => {
  const database = await PGlite.create();
  try {
    await database.exec(
      await readFile('prisma/migrations/202610240001_announcements/migration.sql', 'utf8'),
    );
    await database.exec(`INSERT INTO "Announcement" ("id","title","content","published","pinned","startsAt","endsAt","publishedAt","updatedAt") VALUES
      ('00000000-0000-4000-8000-000000000001','原系统公告','保留旧正文',true,true,'2026-01-01','2100-01-01','2026-01-01',CURRENT_TIMESTAMP),
      ('00000000-0000-4000-8000-000000000002','原草稿','尚未发布',false,false,NULL,NULL,NULL,CURRENT_TIMESTAMP)`);
    await database.exec(
      await readFile(
        'prisma/migrations/202611090001_ota_platform_information/migration.sql',
        'utf8',
      ),
    );
    const result = await database.query(
      'SELECT "channel","platform","sourceName","sourceUrl","title","content","published","pinned","startsAt","endsAt" FROM "Announcement" ORDER BY "title"',
    );
    expect(result.rows).toEqual([
      expect.objectContaining({
        channel: 'SYSTEM',
        platform: null,
        sourceName: null,
        sourceUrl: null,
        title: '原系统公告',
        content: '保留旧正文',
        published: true,
        pinned: true,
        startsAt: expect.any(Date),
        endsAt: expect.any(Date),
      }),
      expect.objectContaining({ channel: 'SYSTEM', title: '原草稿', published: false }),
    ]);
    expect(
      (
        await database.query(
          'SELECT count(*)::int AS count FROM "Announcement" WHERE "channel"=\'OTA\'',
        )
      ).rows,
    ).toEqual([{ count: 0 }]);
  } finally {
    await database.close();
  }
}, 30000);
