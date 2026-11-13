'use client';
import type {
  OperationField,
  OperationFieldKey,
  OperationForm,
  OperationScene,
  OperationTemplate,
} from '../../../../../packages/contracts/src/operations';
import { ContentTextarea } from '../content-limits';
import { Icon } from '../../ui';

const placeholders: Record<OperationFieldKey, string> = {
  topic: '例如：面向本地家庭的周末亲子活动',
  goal: '例如：提升周末入住，推广已确认的房型套餐',
  audience: '例如：本地亲子家庭、商务差旅客人',
  period: '例如：11 月下旬的周末，或填写已确认日期',
  product: '填写真实房型、餐饮、价格与已有权益',
  budget: '例如：2,000 元，用于本次活动执行',
  source: '填写选题摘要，或粘贴参考信息与来源',
  requirements: '例如：表达自然，方便酒店前台同事执行',
};
const advanced = new Set<OperationFieldKey>(['budget', 'source', 'requirements']);
export default function BriefForm({
  template,
  form,
  scene,
  disabled,
  more,
  maxLength,
  onChange,
  onMore,
}: {
  template: OperationTemplate;
  form: OperationForm;
  scene: OperationScene;
  disabled: boolean;
  more: boolean;
  maxLength?: number;
  onChange(patch: Partial<OperationForm>): void;
  onMore(value: boolean): void;
}) {
  const setValue = (key: OperationFieldKey, value: string) =>
    onChange({ values: { ...form.values, [key]: value } });
  function field(f: OperationField) {
    const id = `operation-field-${f.key}`;
    return (
      <div key={f.key} className={`operation-field operation-field-${f.key}`}>
        <label htmlFor={id}>
          {f.label}
          <span className={f.required ? 'operation-required' : 'operation-optional'}>
            {f.required ? '*' : '选填'}
          </span>
        </label>
        {['topic', 'goal', 'audience', 'period', 'budget'].includes(f.key) ? (
          <input
            id={id}
            required={f.required}
            maxLength={maxLength}
            value={form.values[f.key] ?? ''}
            placeholder={placeholders[f.key]}
            onChange={(e) => setValue(f.key, e.target.value)}
          />
        ) : (
          <ContentTextarea
            id={id}
            aria-label={f.label}
            required={f.required}
            maxLength={maxLength}
            rows={2}
            value={form.values[f.key] ?? ''}
            placeholder={placeholders[f.key]}
            onChange={(e) => setValue(f.key, e.target.value)}
          />
        )}
        {scene === 'marketing' && f.key === 'goal' && (
          <div className="operation-suggestions" aria-label="活动目标快捷填写">
            {['提升周末入住', '推广房型套餐', '唤醒会员老客'].map((value) => (
              <button
                type="button"
                className="button outline"
                key={value}
                aria-pressed={form.values.goal === value}
                onClick={() => setValue('goal', value)}
              >
                {value}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <fieldset disabled={disabled} className="operation-brief-fields">
      <div className="operation-field-grid">
        {template.fields.filter((f) => !advanced.has(f.key) || f.required).map(field)}
        {scene === 'video' && (
          <>
            <label className="operation-field">
              发布平台
              <select
                value={form.platform}
                onChange={(e) => onChange({ platform: e.target.value })}
              >
                {['抖音', '小红书', '视频号'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="operation-field">
              视频时长
              <select
                value={form.duration}
                onChange={(e) => onChange({ duration: e.target.value })}
              >
                {['15秒', '30秒', '60秒'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {scene === 'private' && (
          <label className="operation-field">
            发布渠道
            <select value={form.platform} onChange={(e) => onChange({ platform: e.target.value })}>
              {['朋友圈', '会员社群', '老客激活'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <button
        type="button"
        className="text-button operation-more-toggle"
        aria-expanded={more}
        aria-controls="operation-more-fields"
        onClick={() => onMore(!more)}
      >
        <span>{more ? '收起设置' : '更多设置'}</span>
        <small>补充要求、风格与篇幅</small>
        <Icon name={more ? 'up' : 'down'} size={14} />
      </button>
      <div
        id="operation-more-fields"
        hidden={!more}
        className="operation-field-grid operation-more-fields"
      >
        {template.fields.filter((f) => advanced.has(f.key) && !f.required).map(field)}
        <label className="operation-field">
          文案风格
          <select value={form.style} onChange={(e) => onChange({ style: e.target.value })}>
            {template.styles.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="operation-field">
          内容篇幅
          <select value={form.length} onChange={(e) => onChange({ length: e.target.value })}>
            {['简短', '标准', '详细'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
    </fieldset>
  );
}
