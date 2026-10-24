import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space, Switch, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type {
  AnnouncementPage,
  AnnouncementView,
} from '../../../packages/contracts/src/announcements';
import { Icon, PageHeading, StatusTag } from './ui';

type FormValues = {
  title: string;
  content: string;
  published: boolean;
  pinned: boolean;
  startsAt?: string;
  endsAt?: string;
};
const beijingInput = (value: string | null) =>
  value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
const isoTime = (value?: string) => (value ? new Date(`${value}:00+08:00`).toISOString() : null);
const displayTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    : '不限';
const publicationStatus = (item: AnnouncementView) => {
  if (!item.published) return '草稿';
  const now = Date.now();
  if (item.startsAt && new Date(item.startsAt).getTime() > now) return '待展示';
  if (item.endsAt && new Date(item.endsAt).getTime() <= now) return '已结束';
  return '展示中';
};

export default function Announcements() {
  const [data, setData] = useState<AnnouncementPage>({ items: [], total: 0, page: 1 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<AnnouncementView | null | undefined>();
  const [removing, setRemoving] = useState<AnnouncementView>();
  const [form] = Form.useForm<FormValues>();
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<AnnouncementPage>(
      `/admin/announcements?page=${page}&status=${status}&search=${encodeURIComponent(search)}`,
    )
      .then((value) => {
        if (active) {
          setData(value);
          setError('');
        }
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, status, revision]);

  function open(item: AnnouncementView | null) {
    form.resetFields();
    form.setFieldsValue(
      item
        ? {
            title: item.title,
            content: item.content,
            published: item.published,
            pinned: item.pinned,
            startsAt: beijingInput(item.startsAt),
            endsAt: beijingInput(item.endsAt),
          }
        : { title: '', content: '', published: false, pinned: false, startsAt: '', endsAt: '' },
    );
    setEditing(item);
    setError('');
  }
  async function save(values: FormValues) {
    const body = {
      title: values.title,
      content: values.content,
      published: Boolean(values.published),
      pinned: Boolean(values.pinned),
      startsAt: isoTime(values.startsAt),
      endsAt: isoTime(values.endsAt),
    };
    if (body.startsAt && body.endsAt && body.startsAt >= body.endsAt) {
      setError('结束时间必须晚于开始时间');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(
        editing ? `/admin/announcements/${editing.id}` : '/admin/announcements',
        editing ? 'PATCH' : 'POST',
        body,
      );
      setEditing(undefined);
      setNotice(editing ? '公告已更新' : '公告已创建');
      setRevision((v) => v + 1);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!removing) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/announcements/${removing.id}`, 'DELETE');
      setRemoving(undefined);
      setNotice('公告已删除');
      setRevision((v) => v + 1);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="系统公告"
        description="撰写、发布和安排控制台公告的展示时间。"
        actions={
          <Button type="primary" icon={<Icon name="plus" size={17} />} onClick={() => open(null)}>
            新建公告
          </Button>
        }
      />
      <Space className="module-stack" direction="vertical" size="large">
        {error && editing === undefined && !removing && (
          <Alert type="error" showIcon message={error} />
        )}
        {notice && (
          <Alert type="success" showIcon closable onClose={() => setNotice('')} message={notice} />
        )}
        <section className="panel-surface list-panel" aria-label="公告列表">
          <div className="module-toolbar">
            <p>
              公告列表 <span className="count-label">{data.total}</span>
            </p>
            <Space wrap>
              <Select
                aria-label="筛选公告状态"
                value={status}
                style={{ width: 120 }}
                onChange={(value) => {
                  setStatus(value);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'draft', label: '草稿' },
                  { value: 'published', label: '已发布' },
                ]}
              />
              <Input.Search
                aria-label="搜索公告"
                placeholder="搜索标题或正文"
                allowClear
                enterButton="搜索"
                onSearch={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
              />
              <Button
                icon={<Icon name="refresh" size={16} />}
                loading={loading}
                onClick={() => setRevision((v) => v + 1)}
              >
                刷新
              </Button>
            </Space>
          </div>
          <Table
            rowKey="id"
            loading={loading}
            dataSource={data.items}
            scroll={{ x: 900 }}
            pagination={{
              current: page,
              total: data.total,
              pageSize: 20,
              showSizeChanger: false,
              onChange: setPage,
            }}
            columns={[
              {
                title: '标题',
                dataIndex: 'title',
                width: 220,
                render: (value: string, item: AnnouncementView) => (
                  <strong>
                    {item.pinned && <Tag color="blue">置顶</Tag>}
                    {value}
                  </strong>
                ),
              },
              { title: '内容摘要', dataIndex: 'content', ellipsis: true },
              {
                title: '状态',
                width: 100,
                render: (_: unknown, item: AnnouncementView) => (
                  <StatusTag
                    tone={
                      publicationStatus(item) === '展示中'
                        ? 'success'
                        : publicationStatus(item) === '待展示'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {publicationStatus(item)}
                  </StatusTag>
                ),
              },
              { title: '展示开始', dataIndex: 'startsAt', width: 160, render: displayTime },
              { title: '展示结束', dataIndex: 'endsAt', width: 160, render: displayTime },
              {
                title: '操作',
                width: 150,
                render: (_: unknown, item: AnnouncementView) => (
                  <Space>
                    <Button type="link" onClick={() => open(item)}>
                      编辑
                    </Button>
                    <Button
                      type="link"
                      danger
                      onClick={() => {
                        setError('');
                        setRemoving(item);
                      }}
                    >
                      删除
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </section>
      </Space>
      <Modal
        title={editing ? '编辑公告' : '新建公告'}
        open={editing !== undefined}
        onCancel={() => {
          if (!busy) {
            setEditing(undefined);
            setError('');
          }
        }}
        onOk={() => form.submit()}
        okText="保存公告"
        okButtonProps={{ loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        width={680}
        forceRender
      >
        {error && <Alert type="error" showIcon message={error} className="page-feedback" />}
        <Form form={form} layout="vertical" onFinish={save}>
          <Form.Item
            label="标题"
            name="title"
            rules={[{ required: true, whitespace: true, message: '请输入标题' }, { max: 120 }]}
          >
            <Input maxLength={120} showCount />
          </Form.Item>
          <Form.Item
            label="正文（纯文本）"
            name="content"
            rules={[{ required: true, whitespace: true, message: '请输入公告内容' }, { max: 5000 }]}
          >
            <Input.TextArea rows={7} maxLength={5000} showCount />
          </Form.Item>
          <div className="form-grid">
            <Form.Item label="展示开始（北京时间，可留空）" name="startsAt">
              <Input type="datetime-local" />
            </Form.Item>
            <Form.Item label="展示结束（北京时间，可留空）" name="endsAt">
              <Input type="datetime-local" />
            </Form.Item>
          </div>
          <Space size="large" wrap>
            <Form.Item label="发布" name="published" valuePropName="checked">
              <Switch checkedChildren="已发布" unCheckedChildren="草稿" />
            </Form.Item>
            <Form.Item label="置顶" name="pinned" valuePropName="checked">
              <Switch checkedChildren="置顶" unCheckedChildren="普通" />
            </Form.Item>
          </Space>
          <p className="secondary-text">
            已发布公告仅在设定的时间范围内向登录用户展示。撤下后会立即从用户端隐藏。
          </p>
        </Form>
      </Modal>
      <Modal
        title="删除公告"
        open={Boolean(removing)}
        okText="确认删除"
        okButtonProps={{ danger: true, loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        onOk={remove}
        onCancel={() => {
          if (!busy) {
            setRemoving(undefined);
            setError('');
          }
        }}
      >
        {error && <Alert type="error" showIcon message={error} className="page-feedback" />}
        <p>确定删除“{removing?.title}”吗？删除后用户端将不再显示此公告。</p>
      </Modal>
    </>
  );
}
