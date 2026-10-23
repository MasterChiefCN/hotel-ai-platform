import { createApp } from './create-app';
import { loadEnvironment } from '../../../packages/config/src';

async function main() {
  const env = loadEnvironment();
  const app = await createApp();
  await app.listen(env.API_PORT, env.API_HOST);
}
main().catch(() => {
  console.error('API 启动失败，请检查环境变量和基础设施。');
  process.exitCode = 1;
});
