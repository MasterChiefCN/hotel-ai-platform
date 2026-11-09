import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space, Switch, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  otaInformationPlatforms,
  type AnnouncementChannel,
  type OtaInformationPlatform,
  type AnnouncementPage,
  type AnnouncementView,
  type AnnouncementBlock,
  announcementBodySchema,
  announcementText,
} from '../../../packages/contracts/src/announcements';
import AnnouncementEditor from './announcement-editor';
import { Icon, PageHeading, SectionHeading, StatusTag } from './ui';

type FormValues = {
  platform?: OtaInformationPlatform;
  sourceName?: string;
  sourceUrl?: string;
  title: string;
  content: string;
  body?: AnnouncementBlock[];
  published: boolean;
  pinned: boolean;
  startsAt?: string;
  endsAt?: string;
};
export type AnnouncementDraft = Pick<FormValues, 'title' | 'content' | 'platform' | 'sourceUrl'>;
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

export default function Announcements({
  channel = 'SYSTEM',
  initialDraft,
  onDraftConsumed,
}: {
  channel?: AnnouncementChannel;
  initialDraft?: AnnouncementDraft;
  onDraftConsumed?: () => void;
}) {
  const isOta = channel === 'OTA';
  const noun = isOta ? '信息' : '公告';
  const Heading = isOta ? SectionHeading : PageHeading;
  const [data, setData] = useState<AnnouncementPage>({ items: [], total: 0, page: 1 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<AnnouncementView | null | undefined>();
  const [form] = Form.useForm<FormValues>();
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<AnnouncementPage>(
      `/admin/announcements?channel=${channel}&page=${page}&status=${status}&search=${encodeURIComponent(search)}`,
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
  }, [channel, page, search, status, revision]);

  useEffect(() => {
    if (!initialDraft || !isOta) return;
    open(null);
    form.setFieldsValue(initialDraft);
    form.setFieldValue('body', [{ type: 'text', text: initialDraft.content }]);
    setNotice('已载入历史资讯，请核对正文和来源后保存草稿。');
    onDraftConsumed?.();
  }, [initialDraft]);

  function open(item: AnnouncementView | null) {
    setEditorKey((value) => value + 1);
    form.resetFields();
    form.setFieldsValue(
      item
        ? {
            title: item.title,
            content: item.content,
            body: item.body ?? [{ type: 'text', text: item.content }],
            published: item.published,
            pinned: item.pinned,
            startsAt: beijingInput(item.startsAt),
            endsAt: beijingInput(item.endsAt),
            platform: item.platform ?? 'all',
            sourceName: item.sourceName ?? '',
            sourceUrl: item.sourceUrl ?? '',
          }
        : {
            title: '',
            content: '',
            body: [{ type: 'text', text: '' }],
            published: false,
            pinned: false,
            startsAt: '',
            endsAt: '',
            platform: 'all',
            sourceName: '',
            sourceUrl: '',
          },
    );
    setEditing(item);
    setError('');
  }
  async function save(values: FormValues) {
    if (busy || mediaBusy) return;
    const body = {
      channel,
      platform: isOta ? values.platform : null,
      sourceName: isOta ? values.sourceName?.trim() || null : null,
      sourceUrl: isOta ? values.sourceUrl?.trim() || null : null,
      title: values.title,
      content: isOta ? announcementText(values.body ?? []) : values.content,
      ...(isOta ? { body: values.body } : {}),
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
      setNotice(editing ? `${noun}已更新` : `${noun}已创建`);
      setRevision((v) => v + 1);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function remove(item: AnnouncementView) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/announcements/${item.id}`, 'DELETE');
      setNotice(`${noun}已删除`);
      if (data.items.length === 1 && page > 1) setPage((value) => value - 1);
      setRevision((v) => v + 1);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  async function withdraw(item: AnnouncementView) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/announcements/${item.id}`, 'PATCH', { published: false });
      setNotice(`${noun}已撤下`);
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        title={isOta ? 'OTA平台信息' : '系统公告'}
        description={
          isOta
            ? '发布OTA平台动态、功能更新与酒店经营提醒。'
            : '撰写、发布和安排控制台公告的展示时间。'
        }
        actions={
          <Button type="primary" icon={<Icon name="plus" size={17} />} onClick={() => open(null)}>
            新建{noun}
          </Button>
        }
      />
      <Space className="module-stack" direction="vertical" size="large">
        {error && editing === undefined && <Alert type="error" showIcon message={error} />}
        {notice && (
          <Alert type="success" showIcon closable onClose={() => setNotice('')} message={notice} />
        )}
        <section className="panel-surface list-panel" aria-label={`${noun}列表`}>
          <div className="module-toolbar">
            <p>
              {noun}列表 <span className="count-label">{data.total}</span>
            </p>
            <Space wrap>
              <Select
                aria-label={`筛选${noun}状态`}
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
                aria-label={`搜索${noun}`}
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
              ...(isOta
                ? [
                    {
                      title: '所属平台',
                      dataIndex: 'platform',
                      width: 100,
                      render: (value: OtaInformationPlatform) => otaInformationPlatforms[value],
                    },
                  ]
                : []),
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
                width: 190,
                render: (_: unknown, item: AnnouncementView) => (
                  <Space>
                    <Button type="link" disabled={busy || mediaBusy} onClick={() => open(item)}>
                      编辑
                    </Button>
                    {item.published && (
                      <Button
                        type="link"
                        disabled={busy || mediaBusy}
                        onClick={() => void withdraw(item)}
                      >
                        撤下
                      </Button>
                    )}
                    <Button
                      type="link"
                      danger
                      disabled={busy || mediaBusy}
                      onClick={() => void remove(item)}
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
        title={`${editing ? '编辑' : '新建'}${noun}`}
        open={editing !== undefined}
        onCancel={() => {
          if (!busy && !mediaBusy) {
            setEditing(undefined);
            setError('');
          }
        }}
        onOk={() => form.submit()}
        okText={`保存${noun}`}
        footer={
          isOta ? (
            <Space>
              <Button
                disabled={busy || mediaBusy}
                onClick={() => {
                  setEditing(undefined);
                  setError('');
                }}
              >
                取消
              </Button>
              <Button
                disabled={busy || mediaBusy}
                onClick={() => {
                  form.setFieldValue('published', false);
                  form.submit();
                }}
              >
                保存草稿
              </Button>
              <Button
                type="primary"
                aria-label="发布信息"
                aria-busy={busy || mediaBusy}
                loading={busy || mediaBusy}
                onClick={() => {
                  form.setFieldValue('published', true);
                  form.submit();
                }}
              >
                发布信息
              </Button>
            </Space>
          ) : undefined
        }
        okButtonProps={{ loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        width={isOta ? 860 : 680}
        forceRender
      >
        {error && <Alert type="error" showIcon message={error} className="page-feedback" />}
        <Form
          name={`announcements-${channel.toLowerCase()}`}
          form={form}
          layout="vertical"
          onFinish={save}
        >
          <Form.Item
            label="标题"
            name="title"
            rules={[{ required: true, whitespace: true, message: '请输入标题' }, { max: 120 }]}
          >
            <Input maxLength={120} showCount />
          </Form.Item>
          {isOta && (
            <div className="form-grid">
              <Form.Item
                label="所属平台"
                name="platform"
                rules={[{ required: true, message: '请选择所属平台' }]}
              >
                <Select
                  options={Object.entries(otaInformationPlatforms).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                />
              </Form.Item>
              <Form.Item label="信息来源" name="sourceName" rules={[{ max: 100 }]}>
                <Input maxLength={100} placeholder="例如：携程商家后台" />
              </Form.Item>
            </div>
          )}
          {isOta ? (
            <Form.Item
              label="正文"
              name="body"
              rules={[
                {
                  validator: async (_, value) => {
                    const result = announcementBodySchema.safeParse(value);
                    if (!result.success)
                      throw new Error(result.error.issues[0]?.message ?? '请填写正文');
                  },
                },
              ]}
            >
              <AnnouncementEditor key={editorKey} disabled={busy} onBusyChange={setMediaBusy} />
            </Form.Item>
          ) : (
            <Form.Item
              label="正文（纯文本）"
              name="content"
              rules={[
                { required: true, whitespace: true, message: '请输入公告内容' },
                { max: 5000 },
              ]}
            >
              <Input.TextArea rows={7} maxLength={5000} showCount />
            </Form.Item>
          )}
          {isOta && (
            <Form.Item
              label="原文链接（可选）"
              name="sourceUrl"
              rules={[
                { type: 'url', message: '请输入有效的链接' },
                { pattern: /^https?:\/\//, message: '仅支持HTTP或HTTPS链接' },
                { max: 2048 },
              ]}
            >
              <Input placeholder="https://…" maxLength={2048} />
            </Form.Item>
          )}
          <div className="form-grid">
            <Form.Item label="展示开始（北京时间，可留空）" name="startsAt">
              <Input type="datetime-local" />
            </Form.Item>
            <Form.Item label="展示结束（北京时间，可留空）" name="endsAt">
              <Input type="datetime-local" />
            </Form.Item>
          </div>
          <Space size="large" wrap>
            <Form.Item label="发布" name="published" valuePropName="checked" hidden={isOta}>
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
    </>
  );
}
