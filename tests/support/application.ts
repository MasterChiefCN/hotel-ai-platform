import type { NestExpressApplication } from '@nestjs/platform-express';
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
import { SmsTransport } from '../../apps/api/src/modules/identity/phone.service';
import { readTestMail } from './mailbox';
import { DeepSeekSearchTransport } from '../../packages/agent/src/search-transport';
import { keyedHash } from '../../packages/security/src';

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
    smsTransport?: SmsTransport;
    searchTransport?: DeepSeekSearchTransport;
  } = {},
) {
  const db = await testDatabase();
  const storageDirectory = await mkdtemp(join(tmpdir(), 'hotel-ai-test-storage-'));
  const messages: ({ to: string; raw: string } & ReturnType<typeof readTestMail>)[] = [];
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
        const content = readTestMail(raw);
        for (const recipient of session.envelope.rcptTo)
          messages.push({ to: recipient.address, raw, ...content });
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
  if (options.searchTransport)
    builder.overrideProvider(DeepSeekSearchTransport).useValue(options.searchTransport);
  if (options.wechatTransport)
    builder.overrideProvider(WechatTransport).useValue(options.wechatTransport);
  if (options.wechatLoginTransport)
    builder.overrideProvider(WechatLoginTransport).useValue(options.wechatLoginTransport);
  if (options.smsTransport) builder.overrideProvider(SmsTransport).useValue(options.smsTransport);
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
  const app = module.createNestApplication<NestExpressApplication>({
    logger: false,
    rawBody: true,
  });
  app.useBodyParser('json', { limit: Number.MAX_SAFE_INTEGER });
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
    fillRateLimit: (scope: string, value: string, count: number) => {
      const key = keyedHash(env.CHANNEL_ENCRYPTION_KEY, `rate:${scope}`, value);
      const window = { count, resetAt: new Date(Date.now() + 3600_000) };
      return db.database.authRateLimit.upsert({
        where: { key },
        create: { key, ...window },
        update: window,
      });
    },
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
