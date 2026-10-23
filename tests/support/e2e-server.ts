import { createServer } from 'node:http';
import { testApplication } from './application';
import { testUpstream } from './upstream';

// 仅由 Playwright 启动，使用独立数据库 schema 和本机 SMTP 收件箱。
async function main() {
  const upstream = await testUpstream();
  const fixture = await testApplication({
    transport: upstream.transport,
    storageProbe: {
      check: async () => {
        /* 浏览器测试不访问真实腾讯云。 */
      },
    },
  });
  await fixture.app.listen(4000, '127.0.0.1');
  const localKey = 'hotel-ai/users/browser-fixture/test.txt';
  await fixture.storage.local.put(localKey, Buffer.from('browser-local-storage'), 'text/plain');
  const localDownload = await fixture.storage.local.signedDownloadUrl(localKey, 3600);
  const mailbox = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        messages: fixture.messages,
        smtpConfig: fixture.smtpConfig,
        localDownload,
        channelFixture: { baseUrl: 'https://api.example.com', apiKey: upstream.state.key },
      }),
    );
  });
  await new Promise<void>((resolve) => mailbox.listen(43401, '127.0.0.1', resolve));
  const close = async () => {
    mailbox.close();
    await fixture.close();
    await upstream.close();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  console.log('Isolated browser-test API and SMTP mailbox ready.');
}
void main();
