import { Button, Card, Input, Space } from 'antd';
import {
  maxVisualOptions,
  type VisualOption,
} from '../../../../../packages/contracts/src/visual-factory';

export function PromptOptionsEditor({
  options,
  onChange,
  disabled,
}: {
  options: VisualOption[];
  onChange(options: VisualOption[]): void;
  disabled: boolean;
}) {
  function update(id: string, patch: Partial<VisualOption>) {
    onChange(options.map((option) => (option.id === id ? { ...option, ...patch } : option)));
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <strong>
          可选要求开关（{options.length} / {maxVisualOptions}）
        </strong>
        <Button
          size="small"
          disabled={disabled || options.length >= maxVisualOptions}
          onClick={() => onChange([...options, { id: crypto.randomUUID(), label: '', prompt: '' }])}
        >
          添加可选要求
        </Button>
      </div>
      <Space direction="vertical" size={10} className="module-stack">
        {options.map(({ id, label, prompt }) => (
          <Card key={id} size="small">
            <Space direction="vertical" size={8} className="module-stack">
              <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
                <Input
                  aria-label="按钮名称"
                  placeholder="按钮名称"
                  maxLength={60}
                  style={{ width: 260, maxWidth: '100%' }}
                  value={label}
                  disabled={disabled}
                  onChange={(event) => update(id, { label: event.target.value })}
                />
                <Button
                  size="small"
                  danger
                  disabled={disabled}
                  onClick={() => onChange(options.filter((option) => option.id !== id))}
                >
                  删除
                </Button>
              </Space>
              <Input.TextArea
                aria-label="选是时的提示词"
                rows={2}
                maxLength={2000}
                placeholder="选是时的提示词"
                value={prompt}
                disabled={disabled}
                onChange={(event) => update(id, { prompt: event.target.value })}
              />
            </Space>
          </Card>
        ))}
      </Space>
    </div>
  );
}
