'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  AgentFeedbackReason,
  AgentFeedbackRating,
  AgentTaskFeedbackView,
  AgentTaskView,
} from '../../../../../packages/contracts/src/agent';
import { Icon } from '../../ui';
import { downloadMaterial } from '../../../../../packages/client/src/download';
import { summarizeTaskDeliverables } from './deliverables';

const planKindLabels: Record<string, string> = {
  text: '文案方案',
  image: '视觉图片',
  ota: 'OTA 业务',
};

export function TaskProgress({
  task,
  onFillMissing,
}: {
  task: AgentTaskView;
  onFillMissing?: (items: string[]) => void;
}) {
  const [error, setError] = useState('');
  const plan = task.plan;
  const doneCount = plan ? plan.items.filter((i) => i.status === 'DONE').length : 0;
  const totalCount = plan?.items.length ?? 0;
  const percent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const allDone = totalCount > 0 && doneCount === totalCount && !plan?.missingInputs.length;
  const [planOpen, setPlanOpen] = useState(!allDone);
  const userToggled = useRef(false);

  useEffect(() => {
    if (!userToggled.current) {
      const frame = requestAnimationFrame(() => setPlanOpen(!allDone));
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [allDone, task.id]);

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {plan && (
        <div className="agent-sticky-plan-wrap">
          <details
            className="agent-task-plan"
            data-open={planOpen ? 'true' : 'false'}
            data-done={allDone ? 'true' : 'false'}
            open
          >
            <summary
              aria-expanded={planOpen}
              onClick={(e) => {
                e.preventDefault();
                userToggled.current = true;
                setPlanOpen((v) => !v);
              }}
            >
              <span className="agent-plan-title">
                <Icon name="check" size={14} />
                <span>
                  任务计划 · {doneCount}/{totalCount} 已完成
                </span>
              </span>
              <span className="agent-plan-summary-right">
                <span className="agent-plan-percent">{percent}%</span>
                <span
                  className={'agent-plan-meter' + (!allDone && totalCount > 0 ? ' is-active' : '')}
                  aria-hidden="true"
                >
                  <span style={{ width: percent + '%' }} />
                </span>
                <Icon name="down" size={14} className="agent-plan-chevron" />
              </span>
            </summary>
            <div className="agent-collapse" aria-hidden={!planOpen}>
              <div className="agent-collapse-inner">
                <div className="agent-plan-body">
                  <p className="agent-plan-goal">{plan.goal}</p>
                  <ol className="agent-plan-list">
                    {plan.items.map((item) => (
                      <li key={item.id} data-status={item.status}>
                        <span className={'agent-plan-badge ' + item.status}>
                          {item.status === 'DONE'
                            ? '✓ 已完成'
                            : item.status === 'DOING'
                              ? '● 进行中'
                              : '○ 待完成'}
                        </span>
                        <div className="agent-plan-item-main">
                          <div className="agent-plan-item-head">
                            <strong>{item.title}</strong>
                            <span className="agent-plan-kind">
                              {planKindLabels[item.kind] ?? item.kind}
                            </span>
                          </div>
                          <small>{item.criterion}</small>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {!!plan.missingInputs.length && (
                    <div className="agent-plan-missing">
                      <p>待补充：{plan.missingInputs.join('；')}</p>
                      {onFillMissing && (
                        <button
                          type="button"
                          className="agent-clarify-fill"
                          onClick={() => onFillMissing(plan.missingInputs)}
                        >
                          <Icon name="edit" size={13} />
                          填入回复模板
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </details>
        </div>
      )}
      {!!task.otaResults?.length && (
        <div className="agent-ota-results" aria-label="OTA业务成果">
          {task.otaResults.map((r) => (
            <article key={r.id}>
              <strong>{r.title}</strong>
              <span>
                {r.status === 'SUCCEEDED' ? '已完成' : r.status === 'FAILED' ? '未完成' : '处理中'}
              </span>
              <Link href={`/dashboard/ota?creation=${r.creationId}&version=${r.revisionId}`}>
                查看并继续编辑
              </Link>
              {r.materialId && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    setError('');
                    void downloadMaterial(r.materialId!, r.title).catch((e) =>
                      setError(messageOf(e)),
                    );
                  }}
                >
                  下载长图
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}

const feedbackReasons: { value: AgentFeedbackReason; label: string }[] = [
  { value: 'FACTUAL_ERROR', label: '事实有误' },
  { value: 'STYLE_MISMATCH', label: '风格不符' },
  { value: 'INCOMPLETE', label: '结果不完整' },
  { value: 'WRONG_SKILL', label: '技能选择不合适' },
  { value: 'OTHER', label: '其他原因' },
];

export function TaskOutcomeSummary({
  task,
  deliverableCount,
  onContinue,
  onOpenStudio,
}: {
  task: AgentTaskView;
  deliverableCount?: number;
  onContinue?: (prompt: string) => void;
  onOpenStudio?: () => void;
}) {
  const run = task.runs[0];
  if (
    !run ||
    [
      'QUEUED',
      'RUNNING',
      'WAITING_TOOL',
      'WAITING_APPROVAL',
      'WAITING_INPUT',
      'RECONCILIATION',
    ].includes(run.status)
  )
    return null;
  const done = task.plan?.items.filter((item) => item.status === 'DONE').length ?? 0;
  const total = task.plan?.items.length ?? 0;
  const deliverables = deliverableCount ?? summarizeTaskDeliverables(task).total;
  const summary = run.status === 'SUCCEEDED' ? '本轮交付已完成' : '本轮已完成部分交付';
  return (
    <section className="agent-outcome-summary" aria-label="本轮交付摘要">
      <div className="agent-outcome-heading">
        <div>
          <span className="agent-outcome-kicker">交付摘要</span>
          <strong>{summary}</strong>
        </div>
        <span className={'agent-outcome-status ' + run.status}>
          {total ? `${done}/${total} 项计划` : `${deliverables} 项成果`}
        </span>
      </div>
      <div className="agent-outcome-stats">
        <span className="agent-outcome-stat">成果 {deliverables} 项</span>
        <span className="agent-outcome-stat">来源 {task.sources.length} 条</span>
        <span className="agent-outcome-stat">
          执行 {Math.round(run.execution.elapsedMs / 1000)} 秒
        </span>
      </div>
      <div className="agent-outcome-actions">
        {deliverables > 0 && onOpenStudio && (
          <button type="button" className="agent-outcome-primary" onClick={onOpenStudio}>
            <Icon name="panel" size={14} />
            打开成果工作台
          </button>
        )}
        {onContinue && (
          <button
            type="button"
            className="agent-outcome-secondary"
            onClick={() => onContinue('请基于本轮结果继续优化，保留已完成内容。')}
          >
            继续优化
          </button>
        )}
      </div>
    </section>
  );
}

export function TaskFeedback({
  taskId,
  value,
  onSubmitted,
}: {
  taskId: string;
  value: AgentTaskFeedbackView | null;
  onSubmitted?: (feedback: AgentTaskFeedbackView) => void;
}) {
  const [rating, setRating] = useState<AgentFeedbackRating | null>(value?.rating ?? null);
  const [reason, setReason] = useState<AgentFeedbackReason | null>(value?.reason ?? null);
  const [comment, setComment] = useState(value?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (value && rating) {
    return (
      <p className="agent-feedback-thanks">
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="agent-step-check"
        >
          <path className="agent-check-path" d="m5 12 4 4L19 6" />
        </svg>
        感谢反馈，这会帮助助手持续改进。
      </p>
    );
  }
  async function submit(nextRating: AgentFeedbackRating, nextReason = reason) {
    setBusy(true);
    setError('');
    try {
      const next = await api<AgentTaskView>('/agent/tasks/' + taskId + '/feedback', 'POST', {
        rating: nextRating,
        reason: nextReason,
        comment: comment.trim() || null,
      });
      const saved = next.feedback;
      if (saved) {
        setRating(saved.rating);
        setReason(saved.reason);
        setComment(saved.comment ?? '');
        onSubmitted?.(saved);
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const expanded = rating === 'not_helpful';
  return (
    <section className="agent-feedback" aria-label="任务反馈">
      <div className="agent-feedback-head">
        <span>这次结果对你有帮助吗？</span>
        <div className="agent-feedback-rating">
          <button type="button" disabled={busy} onClick={() => void submit('helpful')}>
            有帮助
          </button>
          <button
            type="button"
            aria-expanded={expanded}
            className={expanded ? 'selected' : ''}
            disabled={busy}
            onClick={() => setRating(expanded ? null : 'not_helpful')}
          >
            需要改进
          </button>
        </div>
      </div>
      <div
        className="agent-collapse"
        data-open={expanded ? 'true' : 'false'}
        aria-hidden={!expanded}
      >
        <div className="agent-collapse-inner">
          <div className="agent-feedback-form">
            <div className="agent-feedback-reasons">
              {feedbackReasons.map((item) => (
                <button
                  type="button"
                  className={reason === item.value ? 'selected' : ''}
                  key={item.value}
                  disabled={busy || !expanded}
                  onClick={() => setReason(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <textarea
              value={comment}
              maxLength={500}
              rows={2}
              disabled={busy || !expanded}
              onChange={(e) => setComment(e.target.value)}
              placeholder="可选：补充具体问题"
            />
            <button
              type="button"
              className="agent-feedback-submit"
              disabled={busy || !expanded || !reason}
              onClick={() => void submit('not_helpful', reason)}
            >
              提交反馈
            </button>
          </div>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
