import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { ChannelDetail } from '../../../../../packages/contracts/src/channels';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

interface PreviewRow {
  index: number;
  upstreamId: string;
  alreadyImported: boolean;
  diffLabel: '新增候选' | '上游恢复' | '已在列表';
}

export function ModelImportDialog({
  channelId,
  configurationVersion,
  existingUpstreamIds,
  preview,
  open,
  onClose,
  onUpdated,
}: {
  channelId: string;
  configurationVersion: number;
  existingUpstreamIds: string[];
  preview: NonNullable<ChannelDetail['syncPreview']>;
  open: boolean;
  onClose(): void;
  onUpdated(detail: ChannelDetail): void;
}) {
  const [search, setSearch] = useState('');
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedIndexes([]);
    setSearch('');
    setError('');
  }, [open]);

  const existingSet = useMemo(() => new Set(existingUpstreamIds), [existingUpstreamIds]);
  const restoredSet = useMemo(() => new Set(preview.restored), [preview.restored]);
  const addedSet = useMemo(() => new Set(preview.added), [preview.added]);

  const rows = useMemo<PreviewRow[]>(() => {
    const term = search.trim().toLowerCase();
    return preview.models
      .map((upstreamId, index): PreviewRow => {
        const alreadyImported = existingSet.has(upstreamId);
        return {
          index,
          upstreamId,
          alreadyImported,
          diffLabel: restoredSet.has(upstreamId)
            ? '上游恢复'
            : addedSet.has(upstreamId) && !alreadyImported
              ? '新增候选'
              : '已在列表',
        };
      })
      .filter((row) => !term || row.upstreamId.toLowerCase().includes(term));
  }, [preview.models, search, existingSet, restoredSet, addedSet]);

  function toggleIndex(index: number, checked: boolean) {
    setSelectedIndexes((prev) =>
      checked
        ? prev.includes(index)
          ? prev
          : [...prev, index]
        : prev.filter((item) => item !== index),
    );
  }

  function selectAllImportable() {
    const selectable = rows.filter((r) => !r.alreadyImported).map((r) => r.index);
    setSelectedIndexes((prev) => Array.from(new Set([...prev, ...selectable])).slice(0, 5000));
  }

  async function importSelected() {
    if (!selectedIndexes.length) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<ChannelDetail>(`/admin/channels/${channelId}/sync/apply`, 'POST', {
        configurationVersion,
        selectedIndexes,
      });
      toast.success(`已添加 ${selectedIndexes.length} 个模型，请配置能力后启用。`);
      setSelectedIndexes([]);
      onUpdated(updated);
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="选择要添加的模型"
      open={open}
      width={780}
      className="model-import-modal"
      onCancel={() => {
        if (!busy) onClose();
      }}
      footer={null}
      destroyOnHidden
    >
      <p className="dialog-description">
        拉取时间：{formatBeijingTime(preview.fetchedAt)} · 共 {preview.models.length}{' '}
        个模型，新增候选 {preview.added.length} 个，上游恢复 {preview.restored.length} 个，上游缺失{' '}
        {preview.missing.length} 个。
      </p>
      {error && <Alert type="error" showIcon message={error} />}

      <div className="model-import-toolbar">
        <Input
          aria-label="搜索模型名称"
          placeholder="搜索上游模型 ID…"
          prefix={<Icon name="search" size={15} />}
          value={search}
          allowClear
          onChange={(e) => setSearch(e.target.value)}
        />
        <Space size={8}>
          <Button size="small" disabled={busy} onClick={selectAllImportable}>
            全选
          </Button>
          <Button size="small" disabled={busy} onClick={() => setSelectedIndexes([])}>
            取消全选
          </Button>
        </Space>
      </div>

      <Table<PreviewRow>
        rowKey="index"
        size="small"
        dataSource={rows}
        pagination={{ pageSize: 10, showTotal: (t) => `共 ${t} 项` }}
        columns={[
          {
            title: '选择',
            key: 'select',
            width: 56,
            render: (_, row) => (
              <Checkbox
                aria-label={`选择 ${row.upstreamId}`}
                checked={selectedIndexes.includes(row.index)}
                disabled={busy || row.alreadyImported}
                onChange={(e) => toggleIndex(row.index, e.target.checked)}
              />
            ),
          },
          {
            title: '上游模型 ID',
            dataIndex: 'upstreamId',
            key: 'upstreamId',
            render: (id: string) => <span className="code-text">{id}</span>,
          },
          {
            title: '同步状态',
            key: 'status',
            width: 120,
            render: (_, row) =>
              row.alreadyImported ? (
                <StatusBadge tone="neutral">已添加</StatusBadge>
              ) : (
                <StatusBadge tone="success">{row.diffLabel}</StatusBadge>
              ),
          },
        ]}
      />

      <div className="model-import-footer">
        <span role="status" className="model-import-note">
          已选择 {selectedIndexes.length} 个模型
        </span>
        <Space size={8}>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={busy || selectedIndexes.length === 0}
            onClick={() => void importSelected()}
          >
            {`确定添加（${selectedIndexes.length}）`}
          </Button>
        </Space>
      </div>
    </Modal>
  );
}
