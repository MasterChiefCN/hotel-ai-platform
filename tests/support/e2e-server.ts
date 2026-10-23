import { createServer } from 'node:http';
import { testApplication } from './application';

// 仅由 Playwright 启动，使用独立数据库 schema 和本机 SMTP 收件箱。
async function main() {
  const fixture = await testApplication();
  await fixture.app.listen(4000, '127.0.0.1');
  const mailbox = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ messages: fixture.messages, smtpConfig: fixture.smtpConfig }));
  });
  await new Promise<void>((resolve) => mailbox.listen(43401, '127.0.0.1', resolve));
  const close = async () => {
    mailbox.close();
    await fixture.close();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  console.log('Isolated browser-test API and SMTP mailbox ready.');
}
void main();
