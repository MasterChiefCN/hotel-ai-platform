import { Button, Input, Space } from 'antd';
import {
  DEFAULT_PLAN_BENEFITS,
  MAX_PLAN_BENEFIT_LENGTH,
  MAX_PLAN_BENEFITS,
} from '../../../../../packages/contracts/src/billing';

export interface PlanBenefitDraft {
  id: number;
  text: string;
}

export function PlanBenefitsEditor({
  value,
  onChange,
  disabled,
  quotaLabel,
  batchLabel,
  videoLabel,
}: {
  value: PlanBenefitDraft[] | null;
  onChange(value: PlanBenefitDraft[] | null): void;
  disabled: boolean;
  quotaLabel?: string;
  batchLabel?: string;
  videoLabel: string;
}) {
  const rows = value ?? [];
  const nextId = Math.max(0, ...rows.map((row) => row.id)) + 1;
  const filledRows = rows.filter((row) => row.text.trim());
  const missingDefaults = DEFAULT_PLAN_BENEFITS.filter(
    (text) => !filledRows.some((row) => row.text.trim() === text),
  );
  const preview = value
    ? filledRows
    : DEFAULT_PLAN_BENEFITS.map((text, index) => ({ id: index, text }));

  function move(index: number, offset: -1 | 1) {
    const reordered = [...rows];
    const [row] = reordered.splice(index, 1);
    reordered.splice(index + offset, 0, row!);
    onChange(reordered);
  }

  return (
    <fieldset className="plan-benefits-editor">
      <legend>套餐权益</legend>
      {value ? (
        <>
          <p className="plan-benefits-description">
            自定义权益将显示在用户端套餐卡片。最多 {MAX_PLAN_BENEFITS} 条，每条{' '}
            {MAX_PLAN_BENEFIT_LENGTH} 字。
          </p>
          {rows.map((row, index) => (
            <div className="plan-benefit-row" key={row.id}>
              <Input
                aria-label={`权益 ${index + 1}`}
                maxLength={MAX_PLAN_BENEFIT_LENGTH}
                value={row.text}
                disabled={disabled}
                onChange={(event) => {
                  const text = event.target.value;
                  onChange(rows.map((item) => (item.id === row.id ? { ...item, text } : item)));
                }}
              />
              <Space size={4}>
                <Button
                  size="small"
                  aria-label={`上移权益 ${index + 1}`}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  上移
                </Button>
                <Button
                  size="small"
                  aria-label={`下移权益 ${index + 1}`}
                  disabled={disabled || index === rows.length - 1}
                  onClick={() => move(index, 1)}
                >
                  下移
                </Button>
                <Button
                  size="small"
                  type="text"
                  danger
                  aria-label={`删除权益 ${index + 1}`}
                  disabled={disabled}
                  onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
                >
                  删除
                </Button>
              </Space>
            </div>
          ))}
          <Space wrap>
            <Button
              disabled={disabled || rows.length >= MAX_PLAN_BENEFITS}
              onClick={() => onChange([...rows, { id: nextId, text: '' }])}
            >
              添加权益
            </Button>
            <Button
              disabled={
                disabled ||
                missingDefaults.length === 0 ||
                filledRows.length + missingDefaults.length > MAX_PLAN_BENEFITS
              }
              onClick={() =>
                onChange([
                  ...missingDefaults.map((text, index) => ({ id: nextId + index, text })),
                  ...filledRows,
                ])
              }
            >
              复制默认权益
            </Button>
            <Button type="link" disabled={disabled} onClick={() => onChange(null)}>
              恢复默认
            </Button>
          </Space>
        </>
      ) : (
        <Space wrap>
          <span>使用系统默认</span>
          <Button disabled={disabled} onClick={() => onChange([{ id: 1, text: '' }])}>
            自定义权益
          </Button>
        </Space>
      )}
      <div className="plan-benefits-preview" role="group" aria-label="权益预览">
        <strong>权益预览</strong>
        {quotaLabel && <p>{quotaLabel}</p>}
        {batchLabel && <p>{batchLabel}</p>}
        <p>{videoLabel}</p>
        {preview.length ? (
          <ul>
            {preview.map((row) => (
              <li key={row.id}>{row.text.trim()}</li>
            ))}
          </ul>
        ) : (
          <p>请填写至少一条权益。</p>
        )}
      </div>
    </fieldset>
  );
}
