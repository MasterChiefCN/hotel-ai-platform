import { Button, Space } from 'antd';

export function StickySaveBar({
  dirty,
  busy = false,
  message = '当前有未保存修改',
  onDiscard,
  onSaveDraft,
  onPublish,
  saveLabel = '保存草稿',
  publishLabel,
  canPublish = true,
}: {
  dirty: boolean;
  busy?: boolean;
  message?: string;
  onDiscard?: () => void;
  onSaveDraft: () => void;
  onPublish?: () => void;
  saveLabel?: string;
  publishLabel?: string;
  canPublish?: boolean;
}) {
  if (!dirty) return null;
  return (
    <div className="sticky-save-bar" role="region" aria-label="未保存更改操作栏">
      <span className="sticky-save-label">
        <span className="sticky-save-dot" aria-hidden="true" />
        <span>{message}</span>
      </span>
      <Space wrap size={8}>
        {onDiscard && (
          <Button size="small" disabled={busy} onClick={onDiscard}>
            放弃修改
          </Button>
        )}
        <Button size="small" loading={busy} disabled={busy} onClick={onSaveDraft}>
          {saveLabel}
        </Button>
        {onPublish && publishLabel && (
          <Button
            size="small"
            type="primary"
            loading={busy}
            disabled={busy || !canPublish}
            onClick={onPublish}
          >
            {publishLabel}
          </Button>
        )}
      </Space>
    </div>
  );
}
