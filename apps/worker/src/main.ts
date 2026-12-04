import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { loadEnvironment } from '../../../packages/config/src';
import { QUEUES, type MaintenanceJob } from '../../../packages/contracts/src';
import { createDatabase } from '../../../packages/database/src';
import { maintainBilling } from '../../../packages/billing/src/subscriptions';
import { settleDuePromotions } from '../../../packages/promotion/src/ledger';
import { PromotionProductImages } from '../../../packages/promotion/src/product-images';
import { AnnouncementImageCleanup } from '../../../packages/announcements/src/cleanup';
import { GenerationEngine } from '../../../packages/generation/src/engine';
import { VideoTasks } from '../../../packages/generation/src/video';
import { StorageManager } from '../../../packages/storage/src/manager';
import { OpenAiTransport } from '../../../packages/providers/src/transport';
import { WechatTransport } from '../../../packages/payments/src/wechat';
import { WechatEngine } from '../../../packages/payments/src/engine';
import { WechatReconciler } from '../../../packages/payments/src/reconciliation';
import { RecoveryMailer } from '../../../packages/mail/src/recovery';
import { AgentPlatform } from '../../../packages/agent/src/service';
import { AgentRunner } from '../../../packages/agent/src/runtime';
import { Ota } from '../../../packages/ota/src/service';
import { VisualFactory } from '../../../packages/visual-factory/src/service';
import { VisualBatches } from '../../../packages/visual-factory/src/batches';
import { OtaRenderer } from '../../../packages/ota/src/renderer';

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
    const results = await Promise.allSettled([
      payments.tick(),
      reconciler.tick(),
      payments.checkDuePromotions(),
      settleDuePromotions(database),
    ]);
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
const storage = new StorageManager(database, env);
const engine = new GenerationEngine(database, env, new OpenAiTransport(), storage);
const productImages = new PromotionProductImages(database, storage);
const announcementImages = new AnnouncementImageCleanup(database, storage);
const visualBatches = new VisualBatches(new VisualFactory(engine));
const generationQueue = new Queue<{ requestId: string }>(QUEUES.generation, { connection });
const videoTasks = new VideoTasks(engine);
type VideoQueueJob = { requestId: string; due: number };
const videoQueue = new Queue<VideoQueueJob>('hotel-video', { connection });
const videoWorker = new Worker<VideoQueueJob>(
  'hotel-video',
  (job) => videoTasks.process(job.data.requestId, new Date(job.data.due)),
  { connection, concurrency: 1, maxStalledCount: 0 },
);
videoWorker.on('error', () => console.error('视频任务 Worker 异常'));
videoWorker.on('failed', () => console.error('视频任务执行中断，将从持久任务状态恢复'));
let dispatchingVideo = false;
function dispatchVideo() {
  if (dispatchingVideo) return;
  dispatchingVideo = true;
  void videoTasks
    .dispatch((requestId, due) =>
      videoQueue.add(
        'video',
        { requestId, due: due.getTime() },
        {
          jobId: `${requestId}-${due.getTime()}`,
          attempts: 1,
          removeOnComplete: 100,
          removeOnFail: true,
        },
      ),
    )
    .catch(() => console.error('视频任务派发失败，将在下次调度重试'))
    .finally(() => {
      dispatchingVideo = false;
    });
}
const videoTimer = setInterval(dispatchVideo, 5000);
dispatchVideo();
const otaRenderer = new OtaRenderer(new Ota(engine));
const otaQueue = new Queue<{ renderId: string }>('hotel-ota-render', { connection });
const otaWorker = new Worker<{ renderId: string }>(
  'hotel-ota-render',
  (job) => otaRenderer.process(job.data.renderId),
  { connection, concurrency: 1, maxStalledCount: 0 },
);
otaWorker.on('error', () => console.error('OTA排版任务处理异常'));
otaWorker.on('failed', () => console.error('OTA排版任务执行中断，将按原任务恢复'));
let dispatchingOta = false;
const otaTimer = setInterval(() => {
  if (dispatchingOta) return;
  dispatchingOta = true;
  void otaRenderer
    .tick((renderId) =>
      otaQueue.add(
        'render',
        { renderId },
        {
          jobId: renderId + '-' + Math.floor(Date.now() / 5000),
          attempts: 1,
          removeOnComplete: 20,
          removeOnFail: 20,
        },
      ),
    )
    .catch(() => console.error('OTA排版任务派发失败'))
    .finally(() => {
      dispatchingOta = false;
    });
}, 5000);
const agentRunner = new AgentRunner(new AgentPlatform(engine));
const agentQueue = new Queue<{ runId: string }>('hotel-agent', { connection });
const agentWorker = new Worker<{ runId: string }>(
  'hotel-agent',
  (job) => agentRunner.process(job.data.runId),
  { connection, concurrency: 2, maxStalledCount: 0 },
);
agentWorker.on('error', () => console.error('智能助手任务处理异常'));
agentWorker.on('failed', () => console.error('智能助手任务暂停，请检查任务状态'));
let dispatchingAgent = false;
const agentTimer = setInterval(() => {
  if (dispatchingAgent) return;
  dispatchingAgent = true;
  void agentRunner
    .tick(async (runId) => {
      await agentQueue.add(
        'run',
        { runId },
        {
          jobId: runId + '-' + Math.floor(Date.now() / 5000),
          attempts: 1,
          removeOnComplete: 10,
          removeOnFail: 10,
        },
      );
    })
    .catch(() => console.error('智能助手派发异常，将读取原任务状态'))
    .finally(() => {
      dispatchingAgent = false;
    });
}, 5000);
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
    await visualBatches.tick();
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
async function maintainFiles() {
  const [materials, products, announcements] = await Promise.allSettled([
    engine.materials.maintain(),
    productImages.maintain(),
    announcementImages.maintain(),
  ]);
  if (materials.status === 'rejected' || materials.value.failed)
    console.error('素材维护失败，将重试；请查看文件存储权限');
  if (products.status === 'rejected' || products.value.failed)
    console.error('商城商品图片迁移或清理失败，将重试；请查看文件存储权限');
  if (announcements.status === 'rejected' || announcements.value.failed)
    console.error('公告图片清理失败，将重试；请查看文件存储权限');
}
let fileMaintenance: Promise<void> | undefined;
function scheduleFileMaintenance() {
  fileMaintenance ??= maintainFiles().finally(() => {
    fileMaintenance = undefined;
  });
}
const fileTimer = setInterval(scheduleFileMaintenance, 60000);
scheduleFileMaintenance();

let videoCoverProcessing: Promise<void> | undefined;
function scheduleVideoCover() {
  videoCoverProcessing ??= engine.materials
    .tickVideoCovers()
    .then((result) => {
      if (result?.retry) console.error('视频封面处理失败，将按任务状态重试');
    })
    .catch(() => console.error('视频封面任务读取失败'))
    .finally(() => {
      videoCoverProcessing = undefined;
    });
}
const videoCoverTimer = setInterval(scheduleVideoCover, 4000);
scheduleVideoCover();
const queue = new Queue<MaintenanceJob>(QUEUES.maintenance, { connection });
void queue
  .upsertJobScheduler(
    'billing-maintenance',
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
  clearInterval(fileTimer);
  clearInterval(paymentTimer);
  clearInterval(recoveryTimer);
  clearInterval(agentTimer);
  clearInterval(otaTimer);
  clearInterval(videoTimer);
  clearInterval(videoCoverTimer);
  await videoWorker.close();
  await videoQueue.close();
  await otaWorker.close();
  await otaQueue.close();
  await agentWorker.close();
  await agentQueue.close();
  await generationWorker.close();
  await generationQueue.close();
  await worker.close();
  await queue.close();
  await fileMaintenance;
  await videoCoverProcessing;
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
