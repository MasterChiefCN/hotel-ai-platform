import { useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Space, Switch } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  USAGE_GUIDE_URL_MAX_LENGTH,
  type UsageGuideView,
} from '../../../../../packages/contracts/src/customer-support';
import { toast } from '../../shared/toast';

export function UsageGuideSettings() {
  const [value, setValue] = useState<UsageGuideView>();
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState<'load' | 'link' | 'visibility'>();
  const busy = pending !== undefined;
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');

  async function reload() {
    setPending('load');
    setError('');
    try {
      const current = await api<UsageGuideView>('/customer-support');
      setValue(current);
      setUrl(current.guideUrl);
      setConflict(false);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(undefined);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function save(data: { guideUrl: string } | { guideEnabled: boolean }) {
    if (!value || busy || conflict) return;
    const visibility = 'guideEnabled' in data;
    setError('');
    setPending(visibility ? 'visibility' : 'link');
    try {
      const next = await api<UsageGuideView>('/admin/usage-guide', 'PATCH', {
        guideRevision: value.guideRevision,
        ...data,
      });
      setValue(next);
      if (visibility) {
        toast.success(next.guideEnabled ? '已显示使用说明入口' : '已隐藏使用说明入口');
      } else {
        setUrl(next.guideUrl);
        toast.success('已保存说明链接');
      }
    } catch (cause) {
      setError(messageOf(cause));
      setConflict(cause instanceof ApiError && cause.status === 409);
    } finally {
      setPending(undefined);
    }
  }

  return (
    <Card
      title="使用说明"
      extra={
        <Space size={8}>
          <span>显示使用说明入口</span>
          <Switch
            aria-label="显示使用说明入口"
            checked={Boolean(value?.guideUrl && value.guideEnabled)}
            loading={pending === 'visibility'}
            disabled={!value?.guideUrl || busy || conflict}
            onChange={(guideEnabled) => void save({ guideEnabled })}
          />
        </Space>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save({ guideUrl: url.trim() });
        }}
      >
        <Space direction="vertical" size={12} className="module-stack">
          {error && (
            <Alert
              type="error"
              showIcon
              message={error}
              action={
                (conflict || !value) && (
                  <Button size="small" loading={busy} onClick={() => void reload()}>
                    重新读取设置
                  </Button>
                )
              }
            />
          )}
          <label htmlFor="usage-guide-url">飞书文档链接</label>
          <Input
            id="usage-guide-url"
            type="url"
            value={url}
            maxLength={USAGE_GUIDE_URL_MAX_LENGTH}
            disabled={!value || busy || conflict}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="粘贴飞书文档的 HTTPS 链接"
          />
          <p className="settings-note">
            保存链接并开启后，用户可在控制台顶栏的「返回首页」左侧查看使用说明。
          </p>
          <Button
            type="primary"
            htmlType="submit"
            loading={pending === 'link'}
            disabled={!value || busy || conflict || url.trim() === value.guideUrl}
          >
            保存说明链接
          </Button>
        </Space>
      </form>
    </Card>
  );
}
