import 'reflect-metadata';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageManager } from '../../packages/storage/src/manager';
import { CosConnectionProbe } from '../../apps/api/src/modules/storage/storage.service';
import { Test } from '@nestjs/testing';
import { SMTPServer } from 'smtp-server';
import { AppModule } from '../../apps/api/src/app.module';
import { InfrastructureService } from '../../apps/api/src/infrastructure.service';
import { HttpErrorFilter } from '../../apps/api/src/http-error.filter';
import { loadEnvironment } from '../../packages/config/src';
import { freePort, testDatabase } from './database';
import { OpenAiTransport } from '../../packages/providers/src/transport';
import { WechatTransport } from '../../packages/payments/src/wechat';
import { RecoveryMailer } from '../../packages/mail/src/recovery';
import { WechatLoginTransport } from '../../apps/api/src/modules/identity/wechat.transport';

export { fixturePassword } from './constants';
export async function testApplication(
  options: {
    webOrigin?: string;
    adminOrigin?: string;
    production?: boolean;
    transport?: OpenAiTransport;
    storageProbe?: CosConnectionProbe;
    wechatTransport?: WechatTransport;
    wechatLoginTransport?: WechatLoginTransport;
  } = {},
) {
  const db = await testDatabase();
  const storageDirectory = await mkdtemp(join(tmpdir(), 'hotel-ai-test-storage-'));
  const messages: { to: string; text: string }[] = [];
  const mailPort = await freePort();
  let rejectMail = false;
  const smtp = new SMTPServer({
    logger: false,
    secure: false,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth: (auth, _session, callback) => {
      callback(null, { user: auth.username });
    },
    onData: (stream, session, callback) => {
      let raw = '';
      stream.on('data', (chunk: Buffer) => {
        raw += chunk.toString();
      });
      stream.on('end', () => {
        if (rejectMail) {
          callback(new Error('Test rejection'));
          return;
        }
        const split = raw.indexOf('\r\n\r\n');
        const headers = raw.slice(0, split);
        let text = raw.slice(split + 4);
        if (/Content-Transfer-Encoding: base64/i.test(headers))
          text = Buffer.from(text.replace(/\s/g, ''), 'base64').toString('utf8');
        else
          text = text
            .replace(/=\r?\n/g, '')
            .replace(/=([a-f0-9]{2})/gi, (_match, hex: string) =>
              String.fromCharCode(parseInt(hex, 16)),
            );
        for (const recipient of session.envelope.rcptTo)
          messages.push({ to: recipient.address, text });
        callback();
      });
    },
  });
  smtp.on('error', () => {
    /* 测试端错误由 HTTP 投递结果断言。 */
  });
  await new Promise<void>((resolve) => smtp.listen(mailPort, '127.0.0.1', resolve));
  const env = loadEnvironment({
    NODE_ENV: options.production ? 'production' : 'test',
    DATABASE_URL: db.url,
    REDIS_URL: 'redis://127.0.0.1:6379/15',
    CHANNEL_ENCRYPTION_KEY: '1'.repeat(64),
    WEB_ORIGIN: options.webOrigin ?? 'http://localhost:3000',
    ADMIN_ORIGIN: options.adminOrigin ?? 'http://localhost:3001',
    STORAGE_LOCAL_DIR: storageDirectory,
  });
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.transport) builder.overrideProvider(OpenAiTransport).useValue(options.transport);
  if (options.wechatTransport)
    builder.overrideProvider(WechatTransport).useValue(options.wechatTransport);
  if (options.wechatLoginTransport)
    builder.overrideProvider(WechatLoginTransport).useValue(options.wechatLoginTransport);
  if (options.storageProbe)
    builder.overrideProvider(CosConnectionProbe).useValue(options.storageProbe);
  const storage = new StorageManager(db.database, env);
  const module = await builder
    .overrideProvider(InfrastructureService)
    .useValue({
      env,
      database: db.database,
      storage,
      readiness: async () => ({ database: true, redis: true }),
    })
    .compile();
  const app = module.createNestApplication({ logger: false, rawBody: true });
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new HttpErrorFilter());
  await app.init();
  const smtpConfig = {
    host: '127.0.0.1',
    port: mailPort,
    security: 'NONE',
    username: 'smtp-test',
    password: 'smtp-password-fixture',
    fromEmail: 'noreply@example.test',
    fromName: '智宿AI Test',
    enabled: false,
  };
  return {
    app,
    storage,
    database: db.database,
    messages,
    smtpConfig,
    recoveryMailer: new RecoveryMailer(db.database, env),
    rejectMail: (value: boolean) => {
      rejectMail = value;
    },
    code: (email: string) => {
      const message = messages.filter((m) => m.to === email).at(-1);
      const code = message?.text.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error(`No code in test mailbox: ${email}`);
      return code;
    },
    close: async () => {
      await app.close();
      await new Promise<void>((resolve) => smtp.close(resolve));
      await db.close();
      await rm(storageDirectory, { recursive: true, force: true });
    },
  };
}
