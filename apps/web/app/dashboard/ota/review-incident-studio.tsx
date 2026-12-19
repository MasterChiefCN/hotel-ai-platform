'use client';
import { useEffect, useState, type ReactNode } from 'react';
import {
  otaOutputSchema,
  otaPlatforms,
  type OtaCreation,
  type OtaForm,
  type OtaOutput,
  type OtaRevision,
} from '../../../../../packages/contracts/src/ota';
import {
  generationPhaseLabel,
  generationStatus,
  type GenerationPhase,
} from '../../../../../packages/contracts/src/generation';
import { Brand, Icon } from '../../ui';
import { ContentTextarea } from '../content-limits';
import { formatOutputTxt, outputFieldsFor, splitPlaceholders } from './helpers';
import ReviewUploadExamples from './upload-examples';

export default function ReviewIncidentStudio({
  tab,
  form,
  setForm,
  work,
  revision,
  mobile,
  setMobile,
  busy,
  uploading,
  running,
  partial,
  progress,
  hasGeneration,
  limit,
  textLimit,
  instruction,
  setInstruction,
  editing,
  setEditing,
  copiedKey,
  onCopy,
  onDownloadText,
  onAnalyze,
  onResumePending,
  onSaveEdit,
  renderPicker,
}: {
  tab: 'review' | 'incident';
  form: OtaForm;
  setForm(next: OtaForm): void;
  work?: OtaCreation;
  revision?: OtaRevision;
  mobile: 'input' | 'output';
  setMobile(next: 'input' | 'output'): void;
  busy: boolean;
  uploading: boolean;
  running: boolean;
  partial: string;
  progress?: { id: string; phase: GenerationPhase };
  hasGeneration: boolean;
  limit: number;
  textLimit?: number;
  instruction: string;
  setInstruction(v: string): void;
  editing?: OtaOutput;
  setEditing(v?: OtaOutput): void;
  copiedKey: string;
  onCopy(key: string, value: string): void;
  onDownloadText(value: string): void;
  onAnalyze(): void;
  onResumePending(generationId: string): void;
  onSaveEdit(): void;
  renderPicker(
    ids: string[],
    max: number,
    label: string,
    change: (ids: string[]) => void,
    labelSuffix?: ReactNode,
  ): ReactNode;
}) {
  const [checkedEvidence, setCheckedEvidence] = useState<Record<number, boolean>>({});
  useEffect(() => {
    setCheckedEvidence({});
  }, [revision?.id]);

  const platforms = Object.entries(otaPlatforms).filter(
    ([id]) => tab !== 'incident' || ['ctrip', 'meituan'].includes(id),
  );
  const output = revision?.output;
  const hasOutputReady = !!(output || revision?.formatError);
  const contextLabel = tab === 'incident' ? '事件经过' : '事件补充说明（选填）';
  const requiredMark = (
    <span className="ota-required-mark" aria-hidden="true">
      *
    </span>
  );
  const evidenceTotal = output?.evidence.length ?? 0;
  const evidenceCheckedCount =
    output?.evidence.filter((_, idx) => !!checkedEvidence[idx]).length ?? 0;

  return (
    <>
      <div className="ota-mobile-tabs">
        <button type="button" aria-pressed={mobile === 'input'} onClick={() => setMobile('input')}>
          输入与设置
        </button>
        <button
          type="button"
          aria-pressed={mobile === 'output'}
          onClick={() => setMobile('output')}
        >
          结果与版本
          {hasOutputReady && <span className="ota-mobile-dot" aria-hidden="true" />}
        </button>
      </div>

      <div className="ota-workspace" data-mobile={mobile}>
        <div className="panel ota-input-panel">
          {tab === 'review' && <ReviewUploadExamples platform={form.platform} />}

          <fieldset disabled={busy || running} className="ota-fields">
            <legend className="sr-only">
              {tab === 'review' ? '差评管理' : '异常行为报备'}设置
            </legend>

            <div className="ota-field-block">
              <div className="ota-field-head">
                <span id="ota-platform-label" className="ota-field-label">
                  来源平台
                </span>
                <span className="ota-field-hint">
                  {tab === 'review'
                    ? `自动匹配${otaPlatforms[form.platform]}当前申诉参考规则`
                    : '首期支持携程、美团异常备案'}
                </span>
              </div>
              <div
                className={`ota-platform-group ${tab === 'incident' ? 'is-two' : ''}`}
                role="group"
                aria-labelledby="ota-platform-label"
              >
                {platforms.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    className="ota-platform-pill"
                    aria-pressed={form.platform === id}
                    onClick={() => setForm({ ...form, platform: id as OtaForm['platform'] })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            {limit > 0 &&
              renderPicker(
                form.materialIds,
                limit,
                tab === 'review' ? '差评截图' : '参考图片',
                (materialIds) => setForm({ ...form, materialIds }),
                <>
                  {tab === 'review' ? (
                    <>
                      {requiredMark}
                      <span className="sr-only">（必填）</span>
                    </>
                  ) : (
                    <span className="ota-field-hint">（选填）</span>
                  )}
                  <span className="ota-field-hint">
                    （请上传同一事件的图片，不同事件请分开提交）
                  </span>
                </>,
              )}

            <label className="ota-label-stack">
              <span className="ota-label-row">
                <span>
                  {tab === 'incident' && requiredMark}
                  {contextLabel}
                </span>
                {tab === 'incident' ? (
                  <span className="ota-fact-pills" aria-hidden="true">
                    <span>时间点</span>
                    <span>地点/房号</span>
                    <span>客观行为</span>
                    <span>已采措施</span>
                  </span>
                ) : (
                  <span className="ota-field-hint">仅填写酒店已掌握的客观情况</span>
                )}
              </span>
              <ContentTextarea
                aria-label={contextLabel}
                required={tab === 'incident'}
                value={form.context}
                maxLength={textLimit}
                rows={tab === 'incident' ? 5 : 4}
                placeholder={
                  tab === 'review'
                    ? '填写酒店实际掌握的情况，不补造证据。'
                    : '客观描述事件及已经采取的措施。'
                }
                onChange={(e) => setForm({ ...form, context: e.target.value })}
              />
            </label>

            {form.materialIds.length > limit && (
              <p role="alert" className="ota-warning">
                已选图片超过本次数量上限，请调整参考图数量。
              </p>
            )}

            {work && (
              <label className="ota-label-stack">
                <span>继续调整要求（选填）</span>
                <ContentTextarea
                  aria-label="继续调整要求"
                  value={instruction}
                  maxLength={textLimit}
                  rows={2}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="描述这次希望调整的内容"
                />
              </label>
            )}

            <div className="ota-sticky-dock">
              <p className="ota-dock-note">按实际用量计费，完成后可免费编辑、复制和下载。</p>
              <button
                type="button"
                className="ota-primary-btn"
                disabled={
                  busy || uploading || !hasGeneration || running || form.materialIds.length > limit
                }
                onClick={onAnalyze}
              >
                <Icon name="bulb" size={17} />
                {revision?.generation?.status === 'FAILED'
                  ? '重新分析'
                  : work
                    ? 'AI继续调整'
                    : '开始分析'}
              </button>
            </div>
          </fieldset>
        </div>

        <div className="panel ota-result-panel" aria-live="polite">
          <div className="ota-line ota-result-head">
            <h2>处理结果</h2>
            {output && !editing && (
              <div className="ota-result-quick-actions">
                <button
                  type="button"
                  className="secondary-button ota-compact-btn"
                  disabled={busy}
                  onClick={() =>
                    setEditing(
                      output ?? otaOutputSchema.parse({ summary: revision?.rawText ?? '' }),
                    )
                  }
                >
                  人工编辑
                </button>
                <button
                  type="button"
                  className="secondary-button ota-compact-btn"
                  onClick={() =>
                    onDownloadText(formatOutputTxt(output, revision?.rawText ?? '', tab))
                  }
                >
                  下载TXT
                </button>
              </div>
            )}
          </div>

          {revision?.generation && (
            <p className="ota-help">
              {generationStatus[revision.generation.status]} · 实扣{revision.generation.charged}积分
              {revision.generation.status === 'FAILED' ? ' · 失败调用不收费，可主动重新分析。' : ''}
            </p>
          )}

          {revision?.generation?.status === 'PENDING' && (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => onResumePending(revision.generation!.id)}
            >
              继续读取原请求结果
            </button>
          )}

          {running && (
            <div className="ota-wait">
              <Icon name="refresh" />
              <div>
                <p>
                  {progress && progress.id === revision?.generation?.id
                    ? generationPhaseLabel[progress.phase]
                    : '正在读取分析结果，思考可能需要较长时间。刷新后可以继续查看原请求。'}
                </p>
                {partial && <p>已收到部分内容，正在整理结果…</p>}
              </div>
            </div>
          )}

          {revision?.formatError && (
            <div className="ota-warning">
              <p>结构化结果不可用，原文已保留。可手工整理，或主动重新分析；不会自动重新分析。</p>
              <details>
                <summary>查看原文</summary>
                <pre className="ota-text">{revision.rawText}</pre>
              </details>
            </div>
          )}

          {output && !editing && (
            <div className="ota-output">
              {tab === 'review' && output.appealStatus && (
                <div
                  className={`ota-verdict-hero ${
                    output.appealStatus === '建议申诉' ? 'is-appeal' : 'is-hold'
                  }`}
                >
                  <div className="ota-verdict-top">
                    <span className="badge">{output.appealStatus}</span>
                    {output.category && (
                      <span className="ota-verdict-cat">建议分类：{output.category}</span>
                    )}
                  </div>
                  <p className="ota-verdict-tip">
                    {output.appealStatus === '建议申诉'
                      ? '请核对下方公开回复与申诉文案，并逐项确认举证材料是否齐备。'
                      : '当前材料或评价描述尚不足以支撑申诉，建议先按公开回复安抚客人或补充依据。'}
                  </p>
                </div>
              )}

              {tab === 'incident' && output.category && (
                <div className="ota-verdict-hero is-incident">
                  <div className="ota-verdict-top">
                    <span className="ota-verdict-label">平台审核分类</span>
                    <strong className="ota-verdict-category">{output.category}</strong>
                  </div>
                </div>
              )}

              {outputFieldsFor(tab)
                .filter(([id]) => output[id])
                .map(([id, name]) => (
                  <article className="ota-output-card" key={id}>
                    <div className="ota-line">
                      <h3>{name}</h3>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onCopy(id, String(output[id]))}
                      >
                        <Icon name={copiedKey === id ? 'check' : 'copy'} size={14} />
                        {copiedKey === id ? '已复制' : '复制'}
                      </button>
                    </div>
                    {id === 'reportScript' ? (
                      <p className="ota-text">
                        {splitPlaceholders(String(output[id])).map((seg, i) =>
                          seg.isPlaceholder ? (
                            <mark className="ota-placeholder" key={i}>
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          ),
                        )}
                      </p>
                    ) : (
                      <p className="ota-text">{output[id]}</p>
                    )}
                  </article>
                ))}

              {output.evidence.length > 0 && (
                <article className="ota-output-card">
                  <div className="ota-line">
                    <h3>需要准备的证据</h3>
                    <span className="ota-evidence-progress">
                      已核对 {evidenceCheckedCount} / {evidenceTotal}
                    </span>
                  </div>
                  <ul className="ota-evidence-list">
                    {output.evidence.map((v, i) => (
                      <li key={i}>
                        <label className="ota-evidence-item">
                          <input
                            type="checkbox"
                            checked={!!checkedEvidence[i]}
                            onChange={(e) =>
                              setCheckedEvidence((prev) => ({ ...prev, [i]: e.target.checked }))
                            }
                          />
                          <span className={checkedEvidence[i] ? 'is-checked' : ''}>{v}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </article>
              )}

              {output.risks.length > 0 && (
                <article className="ota-output-card is-risks">
                  <h3>注意事项</h3>
                  <ul>
                    {output.risks.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                </article>
              )}
            </div>
          )}

          {revision && !output && revision.formatError && !editing && (
            <div className="ota-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => setEditing(otaOutputSchema.parse({ summary: revision.rawText }))}
              >
                人工编辑
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => onDownloadText(revision.rawText)}
              >
                下载TXT
              </button>
            </div>
          )}

          {editing && revision && (
            <div className="ota-edit-output">
              {tab === 'review' && (
                <label>
                  申诉建议
                  <select
                    aria-label="申诉建议"
                    value={editing.appealStatus ?? ''}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        appealStatus: e.target.value as OtaOutput['appealStatus'],
                      })
                    }
                  >
                    <option value="" disabled>
                      请选择申诉建议
                    </option>
                    <option value="建议申诉">建议申诉</option>
                    <option value="暂不建议申诉">暂不建议申诉</option>
                  </select>
                </label>
              )}
              {outputFieldsFor(tab)
                .filter(
                  ([id]) =>
                    (tab === 'review' &&
                      ['publicReply', 'basis', 'category', 'appealContent'].includes(id)) ||
                    editing[id] ||
                    id === (tab === 'review' ? 'publicReply' : 'reportScript'),
                )
                .map(([id, name]) => (
                  <label key={id}>
                    {name}
                    <ContentTextarea
                      aria-label={name}
                      rows={id === 'category' ? 2 : 5}
                      value={String(editing[id])}
                      onChange={(e) => setEditing({ ...editing, [id]: e.target.value })}
                    />
                  </label>
                ))}
              <div className="ota-actions">
                <button
                  type="button"
                  disabled={busy || (tab === 'review' && !editing.appealStatus)}
                  onClick={onSaveEdit}
                >
                  保存编辑
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setEditing(undefined)}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {!revision && (
            <div className="ota-empty">
              <Brand linked={false} />
              <div className="ota-empty-checklist">
                <strong>准备开始{tab === 'review' ? '差评管理' : '异常行为报备'}</strong>
                <p>填写左侧资料后提交，结构化建议、免费人工编辑与历史版本将在此保存。</p>
                <ul>
                  <li>已选平台：{otaPlatforms[form.platform]}</li>
                  <li>
                    {tab === 'review' ? '差评截图' : '参考图片'}：已添加 {form.materialIds.length}{' '}
                    张
                  </li>
                  <li>计费说明：按实际模型用量结算，完成后支持无限次免费微调</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
