import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Input, InputNumber, Modal, Popconfirm, Space, Table } from 'antd';
import { api, getCsrfToken, messageOf } from '../../../../../packages/client/src';
import {
  HOME_CASE_IMAGE_MAX_BYTES,
  HOME_CASE_IMAGE_TYPES,
  type AdminHomeCaseView,
} from '../../../../../packages/contracts/src/home-cases';
import { MediaDropzone } from '../../design-system/components/MediaDropzone';
import { PageShell } from '../../design-system/components/PageShell';
import { toast } from '../../shared/toast';

const endpoint = '/admin/home-cases';

export default function HomeCasesPage() {
  const [items, setItems] = useState<AdminHomeCaseView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Partial<AdminHomeCaseView>>();
  const [file, setFile] = useState<File>();
  const [formError, setFormError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      setItems(await api<AdminHomeCaseView[]>(endpoint));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function open(item?: AdminHomeCaseView) {
    setEditing(
      item ?? {
        title: '',
        description: '',
        sortOrder: Math.min(9999, (items.at(-1)?.sortOrder ?? 0) + 10),
      },
    );
    setFile(undefined);
    setFormError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    setFormError('');
    if (!editing.title?.trim() || (!editing.id && !file)) {
      setFormError('请填写案例标题并选择图片');
      return;
    }
    if (file && file.size > HOME_CASE_IMAGE_MAX_BYTES) {
      setFormError('案例图片不能超过 6 MiB');
      return;
    }
    setBusy(true);
    try {
      const data = new FormData();
      data.set('title', editing.title.trim());
      data.set('description', editing.description ?? '');
      data.set('sortOrder', String(editing.sortOrder ?? 0));
      if (editing.id) {
        data.set('id', editing.id);
        data.set('revision', String(editing.revision));
      }
      if (file) data.set('file', file);
      const response = await fetch('/api/v1' + endpoint, {
        method: 'POST',
        body: data,
        headers: { 'x-csrf-token': await getCsrfToken() },
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || '保存失败，请重试');
      }
      setEditing(undefined);
      toast.success('案例已保存');
      await load();
    } catch (cause) {
      setFormError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: AdminHomeCaseView) {
    setBusy(true);
    try {
      await api(endpoint + '/' + item.id + '?revision=' + item.revision, 'DELETE');
      toast.success('案例已删除');
      await load();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell
      title="首页案例"
      description="管理公开首页的效果展示。数字越小越靠前。"
      actions={
        <Button type="primary" onClick={() => open()}>
          新增案例
        </Button>
      }
    >
      {error && <Alert type="error" showIcon message={error} />}
      <Table<AdminHomeCaseView>
        rowKey="id"
        loading={loading}
        dataSource={items}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 600 }}
        columns={[
          {
            title: '图片',
            key: 'image',
            width: 96,
            render: (_, item) => (
              <img
                src={item.imageUrl}
                alt=""
                width={46}
                height={60}
                style={{ objectFit: 'cover', borderRadius: 6 }}
              />
            ),
          },
          { title: '标题', dataIndex: 'title', width: 180 },
          { title: '说明', dataIndex: 'description' },
          { title: '顺序', dataIndex: 'sortOrder', width: 80 },
          {
            title: '操作',
            key: 'actions',
            width: 138,
            render: (_, item) => (
              <Space>
                <Button type="link" disabled={busy} onClick={() => open(item)}>
                  编辑
                </Button>
                <Popconfirm
                  title="从首页删除此案例？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={() => remove(item)}
                  disabled={busy}
                >
                  <Button danger type="link" disabled={busy}>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      {editing && (
        <Modal
          title={editing.id ? '编辑案例' : '新增案例'}
          open
          onCancel={() => setEditing(undefined)}
          closable={!busy}
          maskClosable={!busy}
          keyboard={!busy}
          footer={null}
        >
          <form onSubmit={save}>
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              {formError && <Alert type="error" showIcon message={formError} />}
              <label htmlFor="home-case-title">案例标题</label>
              <Input
                id="home-case-title"
                required
                maxLength={60}
                disabled={busy}
                value={editing.title}
                onChange={(event) => setEditing({ ...editing, title: event.target.value })}
              />
              <label htmlFor="home-case-description">说明</label>
              <Input.TextArea
                id="home-case-description"
                maxLength={240}
                rows={3}
                disabled={busy}
                value={editing.description}
                onChange={(event) => setEditing({ ...editing, description: event.target.value })}
              />
              <label htmlFor="home-case-order">展示顺序</label>
              <InputNumber
                id="home-case-order"
                min={0}
                max={9999}
                precision={0}
                disabled={busy}
                value={editing.sortOrder}
                onChange={(value) => setEditing({ ...editing, sortOrder: value ?? 0 })}
              />
              <MediaDropzone
                ariaLabel={editing.id ? '替换案例图片' : '案例图片'}
                title={editing.id ? '替换案例图片' : '案例图片'}
                accept={HOME_CASE_IMAGE_TYPES}
                disabled={busy}
                fileName={file?.name}
                onFile={setFile}
              />
              <small>
                图片会显示在公开首页。支持 JPG、PNG、WebP，建议使用 3:4 竖图，最大 6 MiB。
              </small>
              <Button type="primary" htmlType="submit" loading={busy}>
                保存案例
              </Button>
            </Space>
          </form>
        </Modal>
      )}
    </PageShell>
  );
}
