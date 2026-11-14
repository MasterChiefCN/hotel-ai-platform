import { createServer } from 'node:http';
import { testApplication } from './application';
import { testUpstream } from './upstream';
import { GenerationService } from '../../apps/api/src/modules/generation/generation.service';
import { PaymentsService } from '../../apps/api/src/modules/payments/payments.service';
import { testWechat, tradeBill } from './wechat';
import { testWechatLogin } from './wechat-login';
import { operationFixture } from './operations';
import { AgentService } from '../../apps/api/src/modules/agent/agent.service';
import { testSearch } from './search';
import { Ota } from '../../packages/ota/src/service';
import { OtaRenderer } from '../../packages/ota/src/renderer';

// 仅由 Playwright 启动，使用独立数据库 schema 和本机 SMTP 收件箱。
async function main() {
  const upstream = await testUpstream();
  const search = await testSearch();
  upstream.state.models.push(
    ...Array.from(
      { length: 12 },
      (_, index) => `catalogue-demo-${String(index + 1).padStart(2, '0')}`,
    ),
  );
  const wechat = testWechat();
  const wechatLogin = testWechatLogin();
  wechat.state.bill = tradeBill([]);
  const fixture = await testApplication({
    webOrigin: 'http://127.0.0.1:3000',
    adminOrigin: 'http://127.0.0.1:3001',
    transport: upstream.transport,
    searchTransport: search.transport,
    wechatTransport: wechat.transport,
    wechatLoginTransport: wechatLogin.transport,
    storageProbe: {
      check: async () => {
        /* 浏览器测试不访问真实腾讯云。 */
      },
    },
  });
  await fixture.app.listen(4000, '127.0.0.1');
  // 浏览器测试不依赖 Redis；使用与生产 Worker 相同的 Outbox 与执行核心。
  const engine = fixture.app.get(GenerationService).engine;
  const otaRenderer = new OtaRenderer(new Ota(engine));
  const payments = fixture.app.get(PaymentsService);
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
      .then(() => payments.reconciler.tick())
      .then(() =>
        otaRenderer.tick(async (id) => {
          const task = otaRenderer.process(id);
          running.add(task);
          void task
            .catch(() => console.error('测试OTA排版失败'))
            .finally(() => running.delete(task));
        }),
      )
      .then(() => fixture.app.get(AgentService).runner.tick())
      .then(() => fixture.recoveryMailer.tick())
      .catch(() => console.error('测试 Outbox 派发失败'))
      .finally(() => {
        pumping = false;
      });
  }, 100);
  const localKey = 'hotel-ai/users/browser-fixture/test.txt';
  let maintainingMaterials = false;
  const materialPump = setInterval(() => {
    if (maintainingMaterials) return;
    maintainingMaterials = true;
    const task = engine.materials.maintain().then(() => undefined);
    running.add(task);
    void task
      .catch(() => console.error('测试素材维护失败'))
      .finally(() => {
        running.delete(task);
        maintainingMaterials = false;
      });
  }, 1000);
  await fixture.storage.local.put(localKey, Buffer.from('browser-local-storage'), 'text/plain');
  const localDownload = await fixture.storage.local.signedDownloadUrl(localKey, 3600);
  let releaseOperationStream: (() => void) | undefined;
  let releaseReasoningStream: (() => void) | undefined;
  const mailbox = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST' && req.url === '/upstream/agent') {
      const chunks: Buffer[] = [];
      req.on('data', (v: Buffer) => chunks.push(v));
      req.on('end', () => {
        try {
          const rows = JSON.parse(
            Buffer.concat(chunks).toString(),
          ) as typeof upstream.state.agentResponses;
          upstream.state.agentResponses = rows;
          res.end('{}');
        } catch {
          res.statusCode = 400;
          res.end('{}');
        }
      });
      return;
    }
    if (req.url === '/upstream/reasoning-stream' && ['POST', 'DELETE'].includes(req.method ?? '')) {
      releaseReasoningStream?.();
      releaseReasoningStream = undefined;
      if (req.method === 'POST') {
        upstream.state.reasoningChunks = [
          { field: 'reasoning_content', text: 'private-browser-thinking-fixture' },
        ];
        upstream.state.reasoningStreamHold = new Promise<void>((resolve) => {
          releaseReasoningStream = resolve;
        });
      } else {
        upstream.state.reasoningChunks = [];
        upstream.state.reasoningStreamHold = null;
      }
      res.end('{}');
      return;
    }
    // Keep a real stream between deltas so layout is checked before structured results arrive.
    if (req.url === '/upstream/operation-stream' && ['POST', 'DELETE'].includes(req.method ?? '')) {
      releaseOperationStream?.();
      releaseOperationStream = undefined;
      if (req.method === 'POST') {
        const output = operationFixture(false, true);
        output.sections[0]!.body =
          '建议方案：保留酒店真实权益，说明活动流程与适用日期。'.repeat(12) +
          '\nhttps://example.test/' +
          'long-activity-link-'.repeat(40) +
          '\n建议方案：分渠道发布活动，核对可售房量、参与条件和推广节奏。'.repeat(40);
        upstream.state.operationResponse = JSON.stringify(output);
        upstream.state.operationStreamHold = new Promise<void>((resolve) => {
          releaseOperationStream = resolve;
        });
      } else {
        upstream.state.operationResponse = null;
        upstream.state.operationStreamHold = null;
      }
      res.end('{}');
      return;
    }
    // 仅限隔离的浏览器测试服务：让模拟上游省略用量，验证失败免收与主动重试。
    if (req.url === '/upstream/missing-usage' && ['POST', 'DELETE'].includes(req.method ?? '')) {
      upstream.state.missingUsage = req.method === 'POST';
      res.end('{}');
      return;
    }
    if (req.method === 'POST' && req.url === '/wechat-login/code') {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString();
        if (body.length > 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const value = JSON.parse(body) as { openid?: unknown };
          if (typeof value.openid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.openid))
            throw new Error();
          res.end(JSON.stringify({ code: wechatLogin.issue(value.openid) }));
        } catch {
          res.statusCode = 400;
          res.end('{}');
        }
      });
      return;
    }
    if (req.method === 'POST' && req.url?.startsWith('/wechat/pay/')) {
      const id = req.url.split('/').at(-1)!;
      void fixture.database.wechatPayment
        .findUniqueOrThrow({ where: { orderId: id } })
        .then(async (p) => {
          const notification = wechat.notification(wechat.paid(p.outTradeNo));
          // 经用户端代理保留通知头与原始字节，覆盖真实公网入口路径。
          const response = await fetch(
            `http://127.0.0.1:3000/api/v1/payments/wechat/notify/${p.configurationId}`,
            {
              method: 'POST',
              headers: { ...notification.headers, 'Content-Type': 'application/json' },
              body: notification.body,
            },
          );
          res.statusCode = response.status;
          res.end(
            response.status === 204 ? undefined : JSON.stringify({ message: 'callback failed' }),
          );
        })
        .catch(() => {
          res.statusCode = 500;
          res.end('{}');
        });
      return;
    }
    res.end(
      JSON.stringify({
        messages: fixture.messages,
        smtpConfig: fixture.smtpConfig,
        localDownload,
        channelFixture: { baseUrl: 'https://api.example.com', apiKey: upstream.state.key },
        searchFixture: { apiKey: search.state.key },
        wechatFixture: { configuration: wechat.fields, credentials: wechat.credentials },
        wechatLoginFixture: wechatLogin.fields,
      }),
    );
  });
  await new Promise<void>((resolve) => mailbox.listen(43401, '127.0.0.1', resolve));
  const close = async () => {
    clearInterval(pump);
    clearInterval(materialPump);
    await Promise.allSettled(running);
    mailbox.close();
    await fixture.close();
    await upstream.close();
    await search.close();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  console.log('Isolated browser-test API and SMTP mailbox ready.');
}
void main();
