import { useState } from 'react';
import { Alert, Button, Input, Modal, Space, Table } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type { ChannelDetail } from '../../../packages/contracts/src/channels';
import { StatusTag } from './ui';

export function ModelImportDialog({
  channel,
  onCancel,
  onAdded,
}: {
  channel: ChannelDetail;
  onCancel: () => void;
  onAdded: (channel: ChannelDetail, count: number) => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const known = new Set(channel.models.map((model) => model.upstreamId));
  const rows = (channel.syncPreview?.models ?? []).map((upstreamId, index) => ({
    index,
    upstreamId,
    existing: known.has(upstreamId),
  }));
  const filtered = rows.filter((row) =>
    row.upstreamId.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const candidates = filtered.filter((row) => !row.existing);
  async function add() {
    if (busy || !selected.length) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<ChannelDetail>(`/admin/channels/${channel.id}/sync/apply`, 'POST', {
        configurationVersion: channel.configurationVersion,
        selectedIndexes: selected,
      });
      onAdded(next, selected.length);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="选择要添加的模型"
      open
      width={1080}
      className="model-import-modal"
      onCancel={() => !busy && onCancel()}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      footer={
        <div className="model-import-footer">
          <span role="status">已选择 {selected.length} 个模型</span>
          <Space>
            <Button disabled={busy} onClick={onCancel}>
              取消
            </Button>
            <Button
              type="primary"
              disabled={!selected.length}
              loading={busy}
              onClick={() => void add()}
            >
              确定添加（{selected.length}）
            </Button>
          </Space>
        </div>
      }
    >
      <p className="settings-note">
        渠道 {channel.name} · 共 {rows.length} 个模型，可添加{' '}
        {rows.filter((row) => !row.existing).length} 个
      </p>
      <div className="model-import-toolbar">
        <Input
          aria-label="搜索模型名称"
          placeholder="搜索模型名称"
          allowClear
          value={search}
          disabled={busy}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <Space>
          <Button
            type="link"
            disabled={busy || !candidates.length}
            title="选择当前搜索结果中所有可添加模型，包含其他页"
            onClick={() =>
              setSelected((current) => [
                ...new Set([...current, ...candidates.map((r) => r.index)]),
              ])
            }
          >
            全选
          </Button>
          <Button type="link" disabled={busy || !selected.length} onClick={() => setSelected([])}>
            取消全选
          </Button>
        </Space>
      </div>
      {error && <Alert showIcon type="error" message={error} role="alert" />}
      <Table
        size="small"
        rowKey="index"
        dataSource={filtered}
        locale={{ emptyText: search ? '没有匹配的模型' : '该渠道未返回模型' }}
        rowSelection={{
          hideSelectAll: true,
          preserveSelectedRowKeys: true,
          selectedRowKeys: selected,
          onChange: (keys) => setSelected(keys.map(Number)),
          getCheckboxProps: (row) => ({
            disabled: busy || row.existing,
            'aria-label': `选择 ${row.upstreamId}`,
          }),
        }}
        pagination={{
          current: page,
          pageSize: 10,
          showSizeChanger: false,
          onChange: setPage,
          hideOnSinglePage: true,
        }}
        columns={[
          {
            title: '上游模型标识',
            dataIndex: 'upstreamId',
            render: (value: string, row) => (
              <span className={row.existing ? 'settings-note' : undefined}>{value}</span>
            ),
          },
          {
            title: '状态',
            width: 100,
            render: (_, row) => <StatusTag>{row.existing ? '已添加' : '可添加'}</StatusTag>,
          },
        ]}
      />
      <p className="settings-note model-import-note">
        全选仅选择当前搜索结果，取消全选会清空全部选择。新增模型默认停用，配置后可启用。
      </p>
    </Modal>
  );
}
