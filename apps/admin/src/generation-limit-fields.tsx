import { Collapse, Form, InputNumber, Select, Space, Switch } from 'antd';
import {
  limitLabels,
  type GenerationLimits,
} from '../../../packages/contracts/src/generation-limits';
type LimitKey = Exclude<keyof GenerationLimits, 'contextOverflow'>;

function LimitControl({
  value,
  onChange,
  label,
  id,
}: {
  value?: number | null;
  onChange?: (value: number | null) => void;
  label: string;
  id?: string;
}) {
  return (
    <Space wrap>
      <Switch
        id={id}
        aria-label={label + '限制'}
        checked={value !== null}
        checkedChildren="限制"
        unCheckedChildren="不限制"
        onChange={(enabled) => onChange?.(enabled ? 1 : null)}
      />
      {value !== null && (
        <InputNumber
          aria-label={label}
          value={value}
          min={1}
          precision={0}
          onChange={(next) => onChange?.(typeof next === 'number' ? next : null)}
        />
      )}
    </Space>
  );
}
function Fields({ keys }: { keys: LimitKey[] }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
        gap: '0 24px',
      }}
    >
      {keys.map((key) => (
        <Form.Item key={key} name={['limits', key]} label={limitLabels[key]}>
          <LimitControl label={limitLabels[key]} />
        </Form.Item>
      ))}
    </div>
  );
}
export function TextLimitFields() {
  return (
    <Fields
      keys={['textMaxOutputTokens', 'textContextTokens', 'textPromptChars', 'textInputChars']}
    />
  );
}
export function ImageLimitFields() {
  return <Fields keys={['imagePromptChars', 'imageDescriptionChars', 'imageInstructionChars']} />;
}
export function AdvancedLimitFields() {
  return (
    <Collapse
      items={[
        {
          key: 'advanced',
          label: '高级设置：历史对话、工具结果与输出文本',
          children: (
            <>
              <Fields
                keys={[
                  'systemPromptChars',
                  'templatePromptChars',
                  'historyTurns',
                  'historyChars',
                  'historyReplyChars',
                  'conversationMessages',
                  'conversationMessageChars',
                  'toolResultChars',
                  'toolArgumentChars',
                  'contextSnippetChars',
                  'textResultChars',
                ]}
              />
              <Form.Item name={['limits', 'contextOverflow']} label="对话超出上限时">
                <Select
                  options={[
                    { value: 'reject', label: '提示精简内容' },
                    { value: 'trim-history', label: '移除较早的完整对话轮次后继续' },
                  ]}
                />
              </Form.Item>
              <p className="muted">
                上下文使用包含工具定义的保守文本估算，并预留已设置的输出额度；图片用量及模型实际窗口由上游判断。当前用户要求与必要系统规则不会静默截断。
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
