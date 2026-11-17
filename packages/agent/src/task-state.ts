import { randomUUID } from 'node:crypto';
import { type AgentRun, Prisma } from '@prisma/client';
import {
  taskPlanSchema,
  outcomeSchema,
  type TaskPlan,
} from '../../contracts/src/agent-capabilities';
import { checkChars, runPolicy } from '../../generation/src/limits';
import { fail, type AgentPlatform } from './service';
import { requestsImage } from './image-intent';
import { otaLayoutOnly } from './tool-visibility';

export class AgentTaskState {
  constructor(readonly p: AgentPlatform) {}
  async read(
    userId: string,
    taskId: string,
    tx: Prisma.TransactionClient | typeof this.p.db = this.p.db,
  ): Promise<TaskPlan | null> {
    const row = await tx.agentTaskState.findFirst({ where: { taskId, userId } });
    if (!row) return null;
    const memory = await this.p.memory(userId, tx);
    if (memory.revision !== row.memoryRevision || memory.profileRevision !== row.profileRevision)
      return null;
    return taskPlanSchema.parse(this.p.open('task-state:' + taskId, row.encryptedState));
  }
  async validateEvidence(tx: Prisma.TransactionClient, run: AgentRun, plan: TaskPlan) {
    for (const item of plan.items) {
      const steps = await tx.agentStep.findMany({
        where: {
          id: { in: item.evidenceStepIds },
          userId: run.userId,
          status: 'SUCCEEDED',
          run: {
            taskId: run.taskId,
            memoryRevision: run.memoryRevision,
            profileRevision: run.profileRevision,
          },
        },
      });
      const messages = await tx.agentMessage.findMany({
        where: {
          id: { in: item.evidenceMessageIds },
          taskId: run.taskId,
          userId: run.userId,
          role: 'assistant',
        },
      });
      if (
        steps.length !== item.evidenceStepIds.length ||
        messages.length !== item.evidenceMessageIds.length
      )
        fail('计划引用了不存在或未完成的交付凭据', 409);
      if (item.status !== 'DONE') continue;
      for (const m of messages) {
        if (
          !(await tx.agentRun.count({
            where: {
              id: m.key.split(':')[0],
              taskId: run.taskId,
              userId: run.userId,
              memoryRevision: run.memoryRevision,
              profileRevision: run.profileRevision,
            },
          }))
        )
          fail('交付凭据使用了旧资料', 409);
      }
      if (!steps.length && !messages.length) fail('完成项需要真实消息或成功工具步骤作为凭据', 409);
      if (
        item.kind === 'image' &&
        !steps.some((s) => ['generate_image', 'revise_image'].includes(s.name))
      )
        fail('图片交付尚无成功生图凭据', 409);
      if (item.kind === 'ota' && !steps.some((s) => ['analyze_ota', 'render_ota'].includes(s.name)))
        fail('OTA交付尚无成功业务凭据', 409);
    }
  }
  async update(run: AgentRun, lease: string, value: unknown) {
    const q = taskPlanSchema.parse(value);
    checkChars(JSON.stringify(q), runPolicy(run).limits.toolArgumentChars, '任务计划');
    return this.p.write(run, lease, async (tx) => {
      const old = await tx.agentTaskState.findUnique({ where: { taskId: run.taskId } });
      const valid =
        old?.memoryRevision === run.memoryRevision && old.profileRevision === run.profileRevision;
      if ((valid ? old!.revision : 0) !== q.revision) fail('任务计划已更新，请读取最新计划', 409);
      await this.validateEvidence(tx, run, q);
      const plan = { ...q, revision: (old?.revision ?? 0) + 1 };
      const data = {
        userId: run.userId,
        runId: run.id,
        revision: plan.revision,
        memoryRevision: run.memoryRevision,
        profileRevision: run.profileRevision,
        encryptedState: this.p.seal('task-state:' + run.taskId, plan),
      };
      await tx.agentTaskState.upsert({
        where: { taskId: run.taskId },
        create: { taskId: run.taskId, ...data },
        update: data,
      });
      await tx.agentRun.update({
        where: { id: run.id },
        data: {
          deliveryCount: plan.items.length,
          completedCount: plan.items.filter((i) => i.status === 'DONE').length,
        },
      });
      await this.p.touch(tx, run.taskId);
      return plan;
    });
  }
  async finish(run: AgentRun, lease: string, value: unknown) {
    const q = outcomeSchema.parse(value);
    checkChars(q.response, runPolicy(run).limits.textResultChars, '交付正文');
    return this.p.write(run, lease, async (tx) => {
      const current = await tx.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      if (current.encryptedOutcome)
        return outcomeSchema.parse(this.p.open(run.id + ':outcome', current.encryptedOutcome));
      const messageId = randomUUID();
      await tx.agentMessage.create({
        data: {
          id: messageId,
          userId: run.userId,
          taskId: run.taskId,
          key: run.id + ':completion',
          role: 'assistant',
          encryptedContent: this.p.seal(messageId, q.response),
        },
      });
      const plan = await this.read(run.userId, run.taskId, tx);
      if (plan) {
        for (const id of q.completedItemIds) {
          const item = plan.items.find((i) => i.id === id);
          if (!item || item.kind !== 'text') fail('只能用本次正文完成计划中的文字交付项', 409);
          item.status = 'DONE';
          item.evidenceMessageIds = [...new Set([...item.evidenceMessageIds, messageId])];
        }
        if (q.completedItemIds.length) {
          plan.revision++;
          await tx.agentTaskState.update({
            where: { taskId: run.taskId },
            data: {
              revision: plan.revision,
              runId: run.id,
              encryptedState: this.p.seal('task-state:' + run.taskId, plan),
            },
          });
        }
        if (
          q.outcome === 'complete' &&
          (plan.missingInputs.length || plan.items.some((i) => i.status !== 'DONE'))
        ) {
          q.outcome = plan.missingInputs.length ? 'needs_input' : 'partial';
          q.reason = '任务计划仍有未完成项目';
        }
      } else if (q.completedItemIds.length) fail('任务计划不存在', 409);
      const pending = await tx.agentStep.count({
        where: { runId: run.id, status: { in: ['WAITING', 'RECONCILIATION', 'FAILED'] } },
      });
      if (pending && q.outcome === 'complete') {
        q.outcome = 'partial';
        q.reason = '仍有未完成或失败的步骤';
      }
      const input = this.p.open<{ message: string; targetArtifactId?: string }>(
        run.id,
        run.encryptedInput,
      );
      if (
        q.outcome === 'complete' &&
        !otaLayoutOnly(input.message) &&
        requestsImage(input.message, !!input.targetArtifactId) &&
        !(await tx.agentArtifact.count({ where: { runId: run.id, userId: run.userId } }))
      ) {
        q.outcome = 'partial';
        q.reason = '本次要求的图片尚无真实生成成果';
      }
      await tx.agentRun.update({
        where: { id: run.id },
        data: { encryptedOutcome: this.p.seal(run.id + ':outcome', q) },
      });
      if (plan)
        await tx.agentRun.update({
          where: { id: run.id },
          data: {
            deliveryCount: plan.items.length,
            completedCount: plan.items.filter((i) => i.status === 'DONE').length,
          },
        });
      await this.p.touch(tx, run.taskId);
      return q;
    });
  }
}
