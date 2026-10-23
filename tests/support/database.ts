import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { Client } from 'pg';
import { createDatabase } from '../../packages/database/src';

export async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}
export async function testDatabase() {
  let embedded: PGlite | undefined;
  let socket: PGLiteSocketServer | undefined;
  let pg: Client | undefined;
  let url: URL;
  const schema = `identity_${randomUUID().replaceAll('-', '')}`;
  if (process.env.TEST_DATABASE_URL) {
    url = new URL(process.env.TEST_DATABASE_URL);
    pg = new Client({ connectionString: url.toString() });
    await pg.connect();
    await pg.query(`CREATE SCHEMA "${schema}"`);
    await pg.query(`SET search_path TO "${schema}"`);
    url.searchParams.set('schema', schema);
  } else {
    embedded = await PGlite.create();
    socket = new PGLiteSocketServer({ db: embedded, port: await freePort(), host: '127.0.0.1' });
    await socket.start();
    url = new URL(
      `postgresql://postgres:postgres@${socket.getServerConn()}/postgres?connection_limit=1&sslmode=disable`,
    );
  }
  for (const folder of (await readdir('prisma/migrations')).filter((f) => /^\d/.test(f)).sort()) {
    const sql = await readFile(`prisma/migrations/${folder}/migration.sql`, 'utf8');
    if (pg) await pg.query(sql);
    else await embedded!.exec(sql);
  }
  const database = createDatabase(url.toString());
  await database.$connect();
  return {
    database,
    url: url.toString(),
    close: async () => {
      await database.$disconnect();
      if (pg) {
        await pg.query(`DROP SCHEMA "${schema}" CASCADE`);
        await pg.end();
      }
      await socket?.stop();
      await embedded?.close();
    },
  };
}
