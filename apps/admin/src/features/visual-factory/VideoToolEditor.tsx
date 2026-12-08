import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Spin, Switch } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  videoTools,
  type AdminVideoToolView,
  type VideoDuration,
  type VideoToolId,
} from '../../../../../packages/contracts/src/video-tools';
import { visualDisclaimerParts } from '../../../../../packages/contracts/src/visual-disclaimer';
import { visualDisclaimerMaxLength } from '../../../../../packages/contracts/src/visual-factory';
import { toast } from '../../shared/toast';
import { DisclaimerEditor } from './DisclaimerEditor';
import { PromptOptionsEditor } from './PromptOptionsEditor';

function VideoToolForm({
  initial,
  onSaved,
}: {
  initial: AdminVideoToolView;
  onSaved(settings: AdminVideoToolView): void;
}) {
  const tool = videoTools[initial.id];
  const [prices, setPrices] = useState(initial.prices);
  const [promptTemplate, setPromptTemplate] = useState(initial.promptTemplate);
  const [promptOptions, setPromptOptions] = useState(initial.promptOptions);
  const [enabled, setEnabled] = useState(initial.disclaimer.enabled);
  const [text, setText] = useState(initial.disclaimer.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textTooLong = enabled && text.length > visualDisclaimerMaxLength;
  const missingText =
    enabled &&
    !visualDisclaimerParts(text)
      .map((part) => part.text)
      .join('')
      .trim();

  async function save() {
    if (busy || textTooLong || missingText) return;
    setBusy(true);
    setError('');
    const nextPrices = Object.fromEntries(
      tool.durations.map((duration) => [duration, prices[duration]?.trim() || null]),
    );
    try {
      const next = await api<AdminVideoToolView>(
        `/admin/visual-factory/video-tools/${initial.id}`,
        'PATCH',
        {
          revision: initial.revision,
          prices: nextPrices,
          ...(promptTemplate !== initial.promptTemplate && { promptTemplate }),
          ...(promptOptions !== initial.promptOptions && {
            promptOptions: promptOptions.filter(
              ({ label, prompt }) => label.trim() || prompt.trim(),
            ),
          }),
          disclaimer: enabled ? { enabled, text } : { enabled },
        },
      );
      onSaved(next);
      toast.success(`${tool.name}设置已保存`);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  function priceInput(duration: VideoDuration) {
    const inputId = `${initial.id}-credits-${duration}`;
    return (
      <Form.Item key={duration} label={`${duration} 秒积分`} htmlFor={inputId}>
        <Input
          id={inputId}
          inputMode="decimal"
          placeholder="待定价"
          value={prices[duration] ?? ''}
          disabled={busy}
          onChange={(event) =>
            setPrices((current) => ({ ...current, [duration]: event.target.value }))
          }
        />
      </Form.Item>
    );
  }

  return (
    <Card title={tool.name}>
      <Form layout="vertical" onFinish={() => void save()}>
        <p className="settings-note">{tool.description}</p>
        {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}
        <Space size={16} wrap align="start">
          {tool.durations.map(priceInput)}
        </Space>
        <Form.Item
          label="卡片提示词"
          htmlFor={`${initial.id}-prompt-template`}
          extra="仅管理员可见。每次生成都会使用。留空恢复默认。"
        >
          <Input.TextArea
            id={`${initial.id}-prompt-template`}
            aria-label="卡片提示词"
            rows={4}
            value={promptTemplate}
            disabled={busy}
            onChange={(event) => setPromptTemplate(event.target.value)}
          />
        </Form.Item>
        <PromptOptionsEditor options={promptOptions} onChange={setPromptOptions} disabled={busy} />
        {initial.legacyPromptTemplate && (
          <Form.Item extra="可将旧文案复制到对应的可选要求。">
            <details>
              <summary>旧版提示词（迁移参考）</summary>
              <Input.TextArea
                aria-label="旧版提示词"
                rows={4}
                value={initial.legacyPromptTemplate}
                readOnly
              />
            </details>
          </Form.Item>
        )}
        <Form.Item label="添加声明" htmlFor={`${initial.id}-disclaimer`}>
          <Switch
            id={`${initial.id}-disclaimer`}
            aria-label={`${tool.name}启用声明`}
            checked={enabled}
            disabled={busy}
            onChange={setEnabled}
          />
        </Form.Item>
        {enabled && (
          <Form.Item
            validateStatus={textTooLong ? 'error' : undefined}
            help={textTooLong ? `声明正文和格式最多 ${visualDisclaimerMaxLength} 字符` : undefined}
          >
            <DisclaimerEditor value={text} onChange={setText} disabled={busy} />
          </Form.Item>
        )}
        <Button
          type="primary"
          htmlType="submit"
          loading={busy}
          disabled={missingText || textTooLong}
        >
          保存配置
        </Button>
      </Form>
    </Card>
  );
}

export function VideoToolEditor({ toolId }: { toolId: VideoToolId }) {
  const [settings, setSettings] = useState<AdminVideoToolView[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    api<AdminVideoToolView[]>('/admin/visual-factory/video-tools').then(
      (result) => {
        if (current) setSettings(result);
      },
      (cause: unknown) => {
        if (current) setError(messageOf(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [retry]);

  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={
          <Button
            size="small"
            onClick={() => {
              setError('');
              setRetry((value) => value + 1);
            }}
          >
            重试
          </Button>
        }
      />
    );
  if (!settings)
    return (
      <div className="module-loading" role="status">
        <Spin />
        正在加载视频卡片配置…
      </div>
    );
  const selected = settings.find(({ id }) => id === toolId);
  if (!selected) return <Alert type="error" showIcon message="视频卡片配置暂不可用" />;
  return (
    <VideoToolForm
      key={selected.id + ':' + selected.revision}
      initial={selected}
      onSaved={(updated) =>
        setSettings((current) => current?.map((item) => (item.id === updated.id ? updated : item)))
      }
    />
  );
}
