import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { loadEnvironment } from '../../../packages/config/src';
import { QUEUES, type MaintenanceJob } from '../../../packages/contracts/src';

const env = loadEnvironment();
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', () => console.error('Worker Redis 连接异常'));
const worker = new Worker<MaintenanceJob>(
  QUEUES.maintenance,
  async (job) => {
    if (job.data.kind !== 'heartbeat') throw new Error('尚未实现的任务类型');
    return { status: 'ok' };
  },
  { connection, concurrency: 2 },
);
worker.on('error', () => console.error('Worker 异常，请检查任务与基础设施'));
worker.on('failed', (job) => console.error(`任务失败：${job?.id ?? 'unknown'}`));
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await worker.close();
  await connection.quit();
}
process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
console.log('Hotel AI Worker 已启动，仅注册基础心跳任务。');
