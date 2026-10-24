import { createServer } from 'node:http';
import { testApplication } from './application';
import { testUpstream } from './upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';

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
  // 浏览器测试不依赖 Redis；使用与生产 Worker 相同的 Outbox 与执行核心。
  const engine = fixture.app.get(GenerationService).engine;
  const running = new Set<Promise<void>>();
  let pumping = false;
  const pump = setInterval(() => {
    if (pumping) return;
    pumping = true;
    void engine
      .dispatch(async (id) => {
        const task = engine.execute(id);
        running.add(task);
        void task
          .catch(() => console.error('测试生成任务失败'))
          .finally(() => running.delete(task));
      })
      .catch(() => console.error('测试 Outbox 派发失败'))
      .finally(() => {
        pumping = false;
      });
  }, 100);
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
    clearInterval(pump);
    await Promise.allSettled(running);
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
