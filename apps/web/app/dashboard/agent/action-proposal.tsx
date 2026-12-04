'use client';
import { useId, useState } from 'react';
import type { AgentActionProposalView } from '../../../../../packages/contracts/src/agent';
import { displayCredits } from '../../../../../packages/contracts/src/credits';
import { videoTools } from '../../../../../packages/contracts/src/video-tools';
import { Icon } from '../../ui';
import CreativeDisclaimer from '../visual-factory/disclaimer';

export default function ActionProposal({
  proposal,
  executionStatus,
  disabled,
  isGuest = false,
  onAction,
  onReplan,
}: {
  proposal: AgentActionProposalView;
  executionStatus?: string;
  disabled: boolean;
  isGuest?: boolean;
  onAction: (
    proposal: AgentActionProposalView,
    action: 'approve' | 'reject' | 'edit',
    direction?: string,
  ) => Promise<boolean>;
  onReplan: () => void;
}) {
  const editorId = useId();
  const [editing, setEditing] = useState(false),
    [direction, setDirection] = useState(proposal.direction),
    [descOpen, setDescOpen] = useState(false),
    [submitting, setSubmitting] = useState<'approve' | 'reject' | 'edit' | null>(null);
  const pending = proposal.status === 'PENDING';
  const isVideo = proposal.tool === 'generate_video';
  const video = isVideo ? proposal.video : null;
  const failed = ['FAILED', 'PARTIAL', 'STOPPED'].includes(executionStatus ?? '');
  const status =
    proposal.status === 'REJECTED'
      ? '已略过'
      : proposal.status === 'STALE'
        ? '已失效'
        : proposal.status === 'APPROVED'
          ? executionStatus === 'SUCCEEDED'
            ? '已完成'
            : failed
              ? '执行已结束'
              : '已批准'
          : '待批准';
  async function runAction(action: 'approve' | 'reject' | 'edit', nextDirection?: string) {
    setSubmitting(action);
    try {
      return await onAction(proposal, action, nextDirection);
    } finally {
      setSubmitting(null);
    }
  }
  if (proposal.status === 'REJECTED')
    return (
      <div className="agent-proposal-skipped">
        <Icon name="check" size={16} />
        已略过这次{isVideo ? '视频' : '图片'}建议
      </div>
    );
  return (
    <section className="agent-action-proposal" aria-label={'创作建议：' + proposal.title}>
      <div className="agent-proposal-heading">
        <span className="agent-proposal-badge">
          <span className="agent-proposal-icon" aria-hidden="true">
            <Icon name={isVideo ? 'video' : 'image'} size={16} />
          </span>
          {pending ? '建议下一步' : '创作建议'}
        </span>
        <small className="agent-proposal-status" data-status={proposal.status} aria-live="polite">
          {status}
        </small>
      </div>
      <div className="agent-proposal-body">
        <h3>{proposal.title}</h3>
        <p className="agent-proposal-reason">{proposal.reason}</p>
        {pending && (
          <>
            <div className="agent-proposal-specs">
              <dl className="agent-proposal-scope">
                <dt>生成内容</dt>
                <dd>
                  {isVideo
                    ? `${video!.source === 'text' ? '文生视频' : videoTools[video!.tool].name} · ${video!.duration} 秒 · ${video!.ratio}`
                    : `1 张${proposal.tool === 'revise_image' ? '调整后的图片' : '宣传配图'} · ${proposal.size === 'auto' ? '自动尺寸' : proposal.size}`}
                </dd>
                <dt>使用素材</dt>
                <dd>
                  {isVideo
                    ? video!.materialNames.join('、') || '使用文字描述'
                    : proposal.materialCount
                      ? proposal.materialCount + ' 张已选素材'
                      : '依据酒店资料创作'}
                  {!isVideo && proposal.usesHotelLogo ? '、已保存的真实 Logo' : ''}
                  {proposal.tool === 'revise_image' ? '，沿用选中图片作为基准' : ''}
                </dd>
              </dl>
              <div className="agent-proposal-price">
                <span>{isVideo ? '视频积分' : '图片积分'}</span>
                <strong>
                  {isGuest ? (
                    <>
                      按量计费 <small>登录后可用</small>
                    </>
                  ) : (
                    <>
                      {displayCredits(isVideo ? video!.credits : proposal.creditsPerImage)}{' '}
                      <small>积分 / {isVideo ? '条' : '张'}</small>
                    </>
                  )}
                </strong>
              </div>
            </div>
            {video?.disclaimer && <CreativeDisclaimer text={video.disclaimer} />}
            {editing ? (
              <div className="agent-proposal-editor">
                <label htmlFor={editorId}>调整画面方向</label>
                <textarea
                  id={editorId}
                  rows={5}
                  maxLength={isVideo ? 4000 : proposal.tool === 'revise_image' ? 1200 : 2000}
                  value={direction}
                  onChange={(e) => setDirection(e.target.value)}
                  disabled={disabled}
                />
                <div className="agent-proposal-actions">
                  <button
                    type="button"
                    disabled={disabled || !!submitting || !direction.trim()}
                    onClick={async () => {
                      if (await runAction('edit', direction.trim())) setEditing(false);
                    }}
                  >
                    {submitting === 'edit' ? '正在更新…' : '更新方案'}
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={disabled || !!submitting}
                    onClick={() => setEditing(false)}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <details
                className="agent-proposal-description"
                data-open={descOpen ? 'true' : 'false'}
                open
              >
                <summary
                  aria-expanded={descOpen}
                  onClick={(e) => {
                    e.preventDefault();
                    setDescOpen((v) => !v);
                  }}
                >
                  <span>查看画面描述</span>
                  <Icon name="down" size={14} className="agent-proposal-desc-chevron" />
                </summary>
                <div className="agent-collapse" aria-hidden={!descOpen}>
                  <div className="agent-collapse-inner">
                    <p>{proposal.direction}</p>
                  </div>
                </div>
              </details>
            )}
            {!editing && (
              <>
                <div className="agent-proposal-actions">
                  <button
                    type="button"
                    className="agent-proposal-approve"
                    disabled={disabled || !!submitting}
                    onClick={() => void runAction('approve')}
                  >
                    {submitting === 'approve' ? (
                      <>
                        <span className="agent-proposal-pulse-dot" aria-hidden="true" />
                        正在批准…
                      </>
                    ) : (
                      <>
                        <Icon name="check" size={15} />
                        批准生成
                      </>
                    )}
                  </button>
                  {(!video || video.tool === 'prompt') && (
                    <button
                      type="button"
                      className="outline"
                      disabled={disabled || !!submitting}
                      onClick={() => {
                        if (isGuest) {
                          void runAction('edit');
                          return;
                        }
                        setDirection(proposal.direction);
                        setEditing(true);
                      }}
                    >
                      调整方向
                    </button>
                  )}
                  <button
                    type="button"
                    className="agent-proposal-skip"
                    disabled={disabled || !!submitting}
                    onClick={() => void runAction('reject')}
                  >
                    {submitting === 'reject' ? '正在略过…' : '暂不需要'}
                  </button>
                </div>
                <p className="agent-proposal-note">
                  批准后开始生成，也可以直接回复“可以”。规划与分析按实际用量计费。
                </p>
              </>
            )}
          </>
        )}
        {proposal.status === 'STALE' && (
          <div className="agent-proposal-ended">
            <p>{proposal.unavailableReason ?? '需求或资料已变化，请重新整理方案。'}</p>
            <button type="button" className="outline" disabled={disabled} onClick={onReplan}>
              重新整理方案
            </button>
          </div>
        )}
        {proposal.status === 'APPROVED' && (
          <div className="agent-proposal-ended" role="status">
            <p>
              {executionStatus === 'SUCCEEDED'
                ? isVideo
                  ? '视频已完成，可以在对话中播放和下载。'
                  : '图片已完成，可在下方成果中预览和继续调整。'
                : failed
                  ? isVideo
                    ? '视频生成未完成，可以重新整理方案。'
                    : '请查看后续执行批次的状态；失败调用可选择重试。'
                  : '已按确认的方案开始制作，结果会显示在对话中。'}
            </p>
            {isVideo && failed && (
              <button type="button" className="outline" disabled={disabled} onClick={onReplan}>
                重新整理方案
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
