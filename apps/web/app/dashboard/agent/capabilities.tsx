'use client';
import Link from 'next/link';
import { useState } from 'react';
import { messageOf } from '../../../../../packages/client/src';
import type { AgentTaskView } from '../../../../../packages/contracts/src/agent';
import { Icon } from '../../ui';
import { downloadMaterial } from '../../../../../packages/client/src/download';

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

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {plan && (
        <details className="agent-task-plan" open={!allDone}>
          <summary>
            <span className="agent-plan-title">
              <Icon name="check" size={14} />
              <span>
                任务计划 · {doneCount}/{totalCount} 已完成
              </span>
            </span>
            <span className="agent-plan-summary-right">
              <span className="agent-plan-percent">{percent}%</span>
              <span className="agent-plan-meter" aria-hidden="true">
                <span style={{ width: percent + '%' }} />
              </span>
              <Icon name="down" size={14} className="agent-plan-chevron" />
            </span>
          </summary>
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
        </details>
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
