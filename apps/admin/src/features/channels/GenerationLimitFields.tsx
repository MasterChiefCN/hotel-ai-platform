import { InputNumber, Select, Switch } from 'antd';
import {
  legacyGenerationLimits,
  limitLabels,
  type GenerationLimits,
} from '../../../../../packages/contracts/src/generation-limits';

type LimitFieldKey = Exclude<keyof GenerationLimits, 'contextOverflow'>;
const LIMIT_KEYS = Object.keys(limitLabels) as LimitFieldKey[];

export function GenerationLimitFields({
  limits,
  disabled,
  onChange,
}: {
  limits: GenerationLimits;
  disabled?: boolean;
  onChange: (next: GenerationLimits) => void;
}) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      <div className="panel-surface">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <strong>上下文超限时处理</strong>
            <p className="settings-note">超出上下文窗口上限时选择直接拒绝或自动裁剪较早对话轮次</p>
          </div>
          <Select
            aria-label="上下文超限时处理"
            value={limits.contextOverflow}
            disabled={disabled}
            style={{ width: 200, maxWidth: '100%' }}
            options={[
              { value: 'reject', label: '拒绝并提示缩短内容' },
              { value: 'trim-history', label: '自动裁剪较早历史' },
            ]}
            onChange={(value) => onChange({ ...limits, contextOverflow: value })}
          />
        </div>
      </div>

      <div className="form-grid">
        {LIMIT_KEYS.map((key) => {
          const label = limitLabels[key];
          const value = limits[key];
          const enabled = value !== null;
          return (
            <div key={key} className="panel-surface" style={{ display: 'grid', gap: 8 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ fontWeight: 500, fontSize: 13 }}>{label}</span>
                <Switch
                  aria-label={`${label}限制`}
                  checked={enabled}
                  disabled={disabled}
                  checkedChildren="限制"
                  unCheckedChildren="不限"
                  onChange={(checked) =>
                    onChange({
                      ...limits,
                      [key]: checked ? (legacyGenerationLimits[key] ?? 2000) : null,
                    })
                  }
                />
              </div>
              {enabled ? (
                <InputNumber
                  aria-label={label}
                  min={1}
                  max={Number.MAX_SAFE_INTEGER}
                  precision={0}
                  value={value}
                  disabled={disabled}
                  style={{ width: '100%' }}
                  onChange={(next) =>
                    onChange({
                      ...limits,
                      [key]: typeof next === 'number' && next > 0 ? next : value,
                    })
                  }
                />
              ) : (
                <span className="settings-note">当前不限制该项</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
