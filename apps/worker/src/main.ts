import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { loadEnvironment } from '../../../packages/config/src';
import { QUEUES, type MaintenanceJob } from '../../../packages/contracts/src';
import { createDatabase } from '../../../packages/database/src';
import { maintainBilling } from '../../../packages/billing/src/subscriptions';
import { GenerationEngine } from '../../../packages/generation/src/engine';
import { StorageManager } from '../../../packages/storage/src/manager';
import { OpenAiTransport } from '../../../packages/providers/src/transport';
import { WechatTransport } from '../../../packages/payments/src/wechat';
import { WechatEngine } from '../../../packages/payments/src/engine';
import { WechatReconciler } from '../../../packages/payments/src/reconciliation';
import { RecoveryMailer } from '../../../packages/mail/src/recovery';

const env = loadEnvironment();
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', () => console.error('Worker Redis 连接异常'));
const database = createDatabase(env.DATABASE_URL);
const recoveryMailer = new RecoveryMailer(database, env);
let sendingRecovery = false;
async function sendRecoveryMail() {
  if (sendingRecovery) return;
  sendingRecovery = true;
  try {
    const result = await recoveryMailer.tick();
    if (result.failed) console.error('找回密码邮件投递失败，将按限制重试，请检查 SMTP 配置');
  } catch {
    console.error('找回密码邮件任务异常，将在下次调度重试');
  } finally {
    sendingRecovery = false;
  }
}
const recoveryTimer = setInterval(() => {
  void sendRecoveryMail();
}, 5000);
void sendRecoveryMail();
const payments = new WechatEngine(database, env, new WechatTransport());
const reconciler = new WechatReconciler(database, payments);
let paymentProcessing = false;
async function processPayments() {
  if (paymentProcessing) return;
  paymentProcessing = true;
  try {
    const results = await Promise.allSettled([payments.tick(), reconciler.tick()]);
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('payment task failed');
  } catch {
    console.error('微信支付查单或对账任务失败，将在下次调度重试');
  } finally {
    paymentProcessing = false;
  }
}
const paymentTimer = setInterval(() => {
  void processPayments();
}, 15000);
void processPayments();
const engine = new GenerationEngine(
  database,
  env,
  new OpenAiTransport(),
  new StorageManager(database, env),
);
const generationQueue = new Queue<{ requestId: string }>(QUEUES.generation, { connection });
const generationWorker = new Worker<{ requestId: string }>(
  QUEUES.generation,
  (job) => engine.execute(job.data.requestId),
  { connection, concurrency: 2, maxStalledCount: 0 },
);
generationWorker.on('error', () => console.error('生成任务 Worker 异常'));
generationWorker.on('failed', (job) => console.error(`生成任务处理失败：${job?.id ?? 'unknown'}`));
let dispatching = false;
async function dispatch() {
  if (dispatching) return;
  dispatching = true;
  try {
    await engine.recover();
    await engine.dispatch(async (requestId) => {
      await generationQueue.add(
        'image',
        { requestId },
        { jobId: requestId, attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
      );
    });
  } catch {
    console.error('生成任务派发失败，将重试派发；不会重试上游调用');
  } finally {
    dispatching = false;
  }
}
const dispatchTimer = setInterval(() => {
  void dispatch();
}, 5000);
void dispatch();
let cleaningReferences = false;
async function cleanReferences() {
  if (cleaningReferences) return;
  cleaningReferences = true;
  try {
    const result = await engine.references.cleanup();
    if (result.failed) console.error('参考图清理失败，将重试；请查看文件存储权限');
  } catch {
    console.error('参考图清理任务异常，将在下次调度重试');
  } finally {
    cleaningReferences = false;
  }
}
const referenceTimer = setInterval(() => {
  void cleanReferences();
}, 60000);
void cleanReferences();
const queue = new Queue<MaintenanceJob>(QUEUES.maintenance, { connection });
void queue
  .upsertJobScheduler(
    'billing-monthly-maintenance',
    { every: 60000 },
    {
      name: 'billing-maintenance',
      data: { kind: 'billing' },
      opts: { removeOnComplete: 10, removeOnFail: 20 },
    },
  )
  .catch(() => console.error('积分维护任务注册失败，请检查 Redis'));
const worker = new Worker<MaintenanceJob>(
  QUEUES.maintenance,
  async (job) => {
    if (job.data.kind === 'billing') return { accounts: await maintainBilling(database) };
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
  clearInterval(dispatchTimer);
  clearInterval(referenceTimer);
  clearInterval(paymentTimer);
  clearInterval(recoveryTimer);
  await generationWorker.close();
  await generationQueue.close();
  await worker.close();
  await queue.close();
  await database.$disconnect();
  await connection.quit();
}
process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
console.log('智宿AI Worker 已启动：图片任务、Outbox 派发、请求恢复及积分维护。');
