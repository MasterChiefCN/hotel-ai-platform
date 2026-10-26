import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { migrationFolders } from '../support/migrations';

it('素材迁移保留过期但未删的参考图、生成文件与历史引用；不恢复主动删除，计入超额而不删图', async () => {
  const schema = `materials_migration_${randomUUID().replaceAll('-', '')}`;
  const pg = process.env.TEST_DATABASE_URL
    ? new Client({ connectionString: process.env.TEST_DATABASE_URL })
    : undefined;
  const embedded = pg ? undefined : await PGlite.create();
  const query = async (sql: string, values: unknown[] = []) =>
    pg ? pg.query(sql, values) : embedded!.query(sql, values);
  const apply = async (folder: string) => {
    const sql = await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8');
    if (pg) await pg.query(sql);
    else await embedded!.exec(sql);
  };
  try {
    if (pg) {
      await pg.connect();
      await pg.query(`CREATE SCHEMA "${schema}"`);
      await pg.query(`SET search_path TO "${schema}"`);
    }
    const migration = '202610260004_material_library';
    for (const folder of (await migrationFolders()).filter((f) => f < migration))
      await apply(folder);
    const user = randomUUID(),
      other = randomUUID(),
      model = randomUUID(),
      price = randomUUID(),
      request = randomUUID(),
      job = randomUUID(),
      asset = randomUUID();
    await query(
      `INSERT INTO "User" (id,username,"passwordHash","updatedAt") VALUES ($1,'materials_legacy','fixture',now()),($2,'materials_other','fixture',now())`,
      [user, other],
    );
    await query(
      `INSERT INTO "PlatformModel" (id,slug,name,kind) VALUES ($1,'legacy-image','旧图片模型','image-generation')`,
      [model],
    );
    await query(
      `INSERT INTO "ModelPriceVersion" (id,"platformModelId",version,"creditRates","effectiveAt") VALUES ($1,$2,1,'{"schemaVersion":2,"kind":"image-generation","creditsPerImage":"5"}',now())`,
      [price, model],
    );
    await query(
      `INSERT INTO "AiRequest" (id,"userId","platformModelId","priceVersionId","idempotencyKey","payloadHash") VALUES ($1,$2,$3,$4,'legacy-ref',repeat('a',64))`,
      [request, user, model, price],
    );
    await query(
      `INSERT INTO "GenerationJob" (id,"userId","requestId","queueJobId",parameters) VALUES ($1,$2,$3,'legacy-job','{}')`,
      [job, user, request],
    );
    await query(
      `INSERT INTO "Asset" (id,"userId","jobId","storageDriver",bucket,region,"objectKey","contentType","sizeBytes") VALUES ($1,$2,$3,'local','local','local','legacy/result.png','image/png',200)`,
      [asset, user, job],
    );
    const ids = Array.from({ length: 5 }, () => randomUUID());
    for (const [index, id] of ids.entries()) {
      const state = ['READY', 'DELETING', 'DELETING', 'DELETED', 'UPLOADING'][index];
      await query(
        `INSERT INTO "ReferenceImage" (id,"userId",state,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes",width,height,sha256,"expiresAt","deletedAt") VALUES ($1,$2,$3::varchar,'local','local','local',$4,'image/png',100,10,10,repeat('b',64),now()-interval '40 days',CASE WHEN $3::varchar='DELETED' THEN now() ELSE NULL END)`,
        [id, user, state, `legacy/${index}.png`],
      );
    }
    await query(
      `INSERT INTO "AuditLog" (id,"actorId",action,"targetType","targetId",detail) VALUES ($1,$2,'reference.removed','ReferenceImage',$3,'{}')`,
      [randomUUID(), user, ids[2]],
    );
    await query(
      `INSERT INTO "RequestReference" ("requestId","referenceId","userId",position) VALUES ($1,$2,$3,0)`,
      [request, ids[0], user],
    );
    await apply(migration);
    const rows = await query(`SELECT id,state,indexed FROM "Material"`);
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    expect(byId.get(ids[0])).toMatchObject({ state: 'READY', indexed: false });
    expect(byId.get(ids[1])).toMatchObject({ state: 'READY' });
    expect(byId.get(ids[2])).toMatchObject({ state: 'DELETING' });
    expect(byId.get(ids[3])).toMatchObject({ state: 'DELETED' });
    expect(byId.get(ids[4])).toMatchObject({ state: 'DELETING' });
    expect(byId.get(asset)).toMatchObject({ state: 'READY', indexed: false });
    expect(
      (
        await query(
          `SELECT "usedBytes"::text,"reservedBytes"::text FROM "StorageAccount" WHERE "userId"=$1`,
          [user],
        )
      ).rows,
    ).toEqual([{ usedBytes: '600', reservedBytes: '0' }]);
    expect(
      (await query(`SELECT "objectKey" FROM "MaterialFile" WHERE "materialId"=$1`, [asset])).rows,
    ).toEqual([{ objectKey: 'legacy/result.png' }]);
    expect(
      (
        await query(`SELECT "materialId",position FROM "RequestMaterial" WHERE "requestId"=$1`, [
          request,
        ])
      ).rows,
    ).toEqual([{ materialId: ids[0], position: 0 }]);
    await query(`UPDATE "MaterialSettings" SET "defaultQuotaBytes"=1`);
    expect((await query(`SELECT COUNT(*)::int AS count FROM "Material"`)).rows[0]!.count).toBe(6);
    await expect(
      query(`UPDATE "RequestMaterial" SET position=1 WHERE "requestId"=$1`, [request]),
    ).rejects.toThrow();
    await expect(
      query(`UPDATE "MaterialFile" SET "objectKey"='other/path.png' WHERE id=$1`, [asset]),
    ).rejects.toThrow();
    await expect(
      query(
        `INSERT INTO "MaterialFile" (id,"materialId","userId",role,"storageDriver",bucket,region,"objectKey","contentType","sizeBytes") VALUES ($1,$2,$3,'THUMBNAIL','local','local','local','cross-user.png','image/png',100)`,
        [randomUUID(), asset, other],
      ),
    ).rejects.toThrow();
    await expect(
      query(
        `INSERT INTO "Material" (id,"userId",source,name,"legacyAssetId") VALUES ($1,$2,'AIGC','越权',$3)`,
        [randomUUID(), other, asset],
      ),
    ).rejects.toThrow();
    expect(
      (await query(`SELECT "payloadHash" FROM "AiRequest" WHERE id=$1`, [request])).rows[0]!
        .payloadHash,
    ).toBe('a'.repeat(64));
  } finally {
    if (pg) {
      await pg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pg.end();
    }
    await embedded?.close();
  }
});
