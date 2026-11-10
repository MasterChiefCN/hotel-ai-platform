import { testApplication } from './application';

// 浏览器回归专用隔离服务，不使用开发环境数据库或真实模型。
async function main() {
  const fixture = await testApplication({
    webOrigin: 'http://127.0.0.1:3000',
    adminOrigin: 'http://127.0.0.1:3001',
  });
  await fixture.app.listen(0, '127.0.0.1');
  const address = fixture.app.getHttpServer().address() as { port: number };
  process.send?.({ ready: true, port: address.port });
  process.on('message', (message) => {
    if (message === 'counts')
      void fixture.database.aiRequest.count().then((requests) => process.send?.({ requests }));
    if (message === 'close') void fixture.close().then(() => process.exit(0));
  });
}
void main().catch(() => {
  process.send?.({ failed: true });
  process.exit(1);
});
