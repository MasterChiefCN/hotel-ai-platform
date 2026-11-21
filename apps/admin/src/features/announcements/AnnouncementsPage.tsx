import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Select, Space, Switch, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  announcementBodySchema,
  announcementDocument,
  announcementFromText,
  announcementText,
  otaInformationPlatforms,
  type AnnouncementBody,
  type AnnouncementChannel,
  type AnnouncementPage,
  type AnnouncementView,
  type OtaInformationPlatform,
} from '../../../../../packages/contracts/src/announcements';
import { FilterBar } from '../../design-system/components/FilterBar';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime, fromBeijingInputValue, toBeijingInputValue } from '../../shared/format';
import { toast } from '../../shared/toast';
import { AnnouncementEditor } from './AnnouncementEditor';

export interface AnnouncementDraft {
  title: string;
  content: string;
  platform?: OtaInformationPlatform;
  sourceName?: string;
  sourceUrl?: string;
}

export function AnnouncementsPage({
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

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 20>(10);
  const [status, setStatus] = useState<'all' | 'draft' | 'published'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [data, setData] = useState<AnnouncementPage>({ items: [], total: 0, page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<AnnouncementView | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState<AnnouncementBody>(() => announcementFromText(''));
  const [platform, setPlatform] = useState<OtaInformationPlatform>('ctrip');
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [pinned, setPinned] = useState(false);
  const [startsAtInput, setStartsAtInput] = useState('');
  const [endsAtInput, setEndsAtInput] = useState('');
  const [mediaBusy, setMediaBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState('');

  const loadList = useCallback(
    async (
      targetPage = page,
      targetSize = pageSize,
      targetStatus = status,
      targetSearch = searchTerm,
    ) => {
      setLoading(true);
      setError('');
      try {
        const qs = new URLSearchParams({
          channel,
          page: String(targetPage),
          pageSize: String(targetSize),
          status: targetStatus,
          search: targetSearch,
        });
        setData(await api<AnnouncementPage>(`/admin/announcements?${qs.toString()}`));
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading(false);
      }
    },
    [channel, page, pageSize, status, searchTerm],
  );

  useEffect(() => {
    void loadList(page, pageSize, status, searchTerm);
  }, [channel, page, pageSize, status, searchTerm, loadList]);

  useEffect(() => {
    if (!initialDraft) return;
    setEditing(null);
    setTitle(initialDraft.title);
    setBody(announcementFromText(initialDraft.content));
    setPlatform(initialDraft.platform ?? 'ctrip');
    setSourceName(initialDraft.sourceName ?? '');
    setSourceUrl(initialDraft.sourceUrl ?? '');
    setPinned(false);
    setStartsAtInput('');
    setEndsAtInput('');
    setDrawerError('');
    setDrawerOpen(true);
    onDraftConsumed?.();
  }, [initialDraft, onDraftConsumed]);

  function openCreate() {
    setEditing(null);
    setTitle('');
    setBody(announcementFromText(''));
    setPlatform('ctrip');
    setSourceName('');
    setSourceUrl('');
    setPinned(false);
    setStartsAtInput('');
    setEndsAtInput('');
    setDrawerError('');
    setDrawerOpen(true);
  }

  function openEdit(item: AnnouncementView) {
    setEditing(item);
    setTitle(item.title);
    setBody(announcementDocument(item.body, item.content));
    setPlatform(item.platform ?? 'ctrip');
    setSourceName(item.sourceName ?? '');
    setSourceUrl(item.sourceUrl ?? '');
    setPinned(item.pinned);
    setStartsAtInput(toBeijingInputValue(item.startsAt));
    setEndsAtInput(toBeijingInputValue(item.endsAt));
    setDrawerError('');
    setDrawerOpen(true);
  }

  async function save(publish: boolean) {
    if (mediaBusy) return;
    setDrawerError('');
    if (!title.trim()) {
      setDrawerError('请输入标题');
      return;
    }
    const parsedBody = announcementBodySchema.safeParse(body);
    if (!parsedBody.success) {
      setDrawerError(parsedBody.error.issues[0]?.message ?? '请输入正文或添加图片');
      return;
    }
    if (isOta && sourceUrl.trim() && !/^https?:\/\//.test(sourceUrl.trim())) {
      setDrawerError('仅支持HTTP或HTTPS链接');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        channel,
        platform: isOta ? platform : null,
        sourceName: isOta && sourceName.trim() ? sourceName.trim() : null,
        sourceUrl: isOta && sourceUrl.trim() ? sourceUrl.trim() : null,
        title: title.trim(),
        content: announcementText(parsedBody.data),
        body: parsedBody.data,
        published: publish,
        pinned,
        startsAt: fromBeijingInputValue(startsAtInput),
        endsAt: fromBeijingInputValue(endsAtInput),
      };
      if (editing) {
        await api(`/admin/announcements/${editing.id}`, 'PATCH', payload);
      } else {
        await api('/admin/announcements', 'POST', payload);
      }
      toast.success(publish ? `已发布${noun}「${title.trim()}」` : `已保存${noun}草稿`);
      setDrawerOpen(false);
      await loadList(page, pageSize, status, searchTerm);
    } catch (e) {
      setDrawerError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function unpublish(item: AnnouncementView) {
    setBusy(true);
    try {
      await api(`/admin/announcements/${item.id}`, 'PATCH', { published: false });
      toast.success(`${noun}已撤下`);
      await loadList(page, pageSize, status, searchTerm);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: AnnouncementView) {
    setBusy(true);
    try {
      await api(`/admin/announcements/${item.id}`, 'DELETE');
      toast.success(`${noun}已删除`);
      await loadList(page, pageSize, status, searchTerm);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const listContent = (
    <>
      {error && <Alert type="error" showIcon message={error} />}

      <section className="panel-surface list-panel" aria-label={`${noun}列表`}>
        <FilterBar
          title={isOta ? 'OTA 平台信息列表' : '公告列表'}
          count={data.total}
          pills={[
            { key: 'all', label: '全部' },
            { key: 'published', label: '已发布' },
            { key: 'draft', label: '草稿' },
          ]}
          activePill={status}
          onPillChange={(k) => {
            setPage(1);
            setStatus(k as 'all' | 'draft' | 'published');
          }}
          controls={
            <Space size={8} wrap>
              <Select
                aria-label={`筛选${noun}状态`}
                value={status}
                style={{ width: 120 }}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'published', label: '已发布' },
                  { value: 'draft', label: '草稿' },
                ]}
                onChange={(val) => {
                  setPage(1);
                  setStatus(val);
                }}
              />
              <Input.Search
                aria-label={`搜索${noun}`}
                placeholder={`搜索${noun}标题或正文…`}
                allowClear
                style={{ width: 220 }}
                value={searchInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchInput(val);
                  if (!val) {
                    setPage(1);
                    setSearchTerm('');
                  }
                }}
                onSearch={(val) => {
                  setPage(1);
                  setSearchTerm(val.trim());
                }}
              />
              {isOta && (
                <Button type="primary" icon={<Icon name="plus" size={14} />} onClick={openCreate}>
                  新建{noun}
                </Button>
              )}
            </Space>
          }
        />

        <Table<AnnouncementView>
          rowKey="id"
          loading={loading}
          dataSource={data.items}
          pagination={{
            current: page,
            pageSize,
            total: data.total,
            pageSizeOptions: [10, 20],
            showSizeChanger: true,
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps === 20 ? 20 : 10);
            },
          }}
          columns={[
            {
              title: '标题',
              key: 'title',
              render: (_, item) => (
                <div>
                  <strong>{item.title}</strong>
                  <div className="settings-note">
                    {item.pinned ? '置顶 · ' : ''}
                    {isOta && item.platform ? `${otaInformationPlatforms[item.platform]} · ` : ''}
                    {item.content.slice(0, 60)}
                    {item.content.length > 60 ? '…' : ''}
                  </div>
                </div>
              ),
            },
            {
              title: '状态',
              key: 'published',
              width: 110,
              render: (_, item) => (
                <StatusBadge tone={item.published ? 'success' : 'neutral'}>
                  {item.published ? '展示中' : '草稿'}
                </StatusBadge>
              ),
            },
            {
              title: '展示周期（北京时间）',
              key: 'window',
              width: 240,
              render: (_, item) =>
                item.startsAt || item.endsAt
                  ? `${item.startsAt ? formatBeijingTime(item.startsAt, false) : '立即'} ~ ${item.endsAt ? formatBeijingTime(item.endsAt, false) : '长期'}`
                  : '长期展示',
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              key: 'updatedAt',
              width: 165,
              render: (v: string) => formatBeijingTime(v),
            },
            {
              title: '操作',
              key: 'actions',
              width: 190,
              render: (_, item) => (
                <Space size={8}>
                  <Button size="small" disabled={busy} onClick={() => openEdit(item)}>
                    编辑
                  </Button>
                  {item.published && (
                    <Button size="small" disabled={busy} onClick={() => void unpublish(item)}>
                      撤下
                    </Button>
                  )}
                  <Button size="small" danger disabled={busy} onClick={() => void remove(item)}>
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </section>

      <WorkDrawer
        open={drawerOpen}
        title={`${editing ? '编辑' : '新建'}${noun}`}
        width={880}
        busy={busy || mediaBusy}
        onClose={() => setDrawerOpen(false)}
        footer={
          <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
            <Button disabled={busy || mediaBusy} onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Space size={8}>
              <Button
                aria-label="保存草稿"
                aria-busy={busy}
                loading={busy}
                disabled={busy || mediaBusy}
                onClick={() => void save(false)}
              >
                保存草稿
              </Button>
              <Button
                type="primary"
                aria-label={`发布${noun}`}
                aria-busy={busy}
                loading={busy}
                disabled={busy || mediaBusy}
                onClick={() => void save(true)}
              >
                发布{noun}
              </Button>
            </Space>
          </Space>
        }
      >
        {drawerError && (
          <Alert type="error" showIcon message={drawerError} style={{ marginBottom: 12 }} />
        )}

        <Form layout="vertical" component="div">
          <Form.Item label="标题" required>
            <Input
              aria-label="标题"
              maxLength={120}
              placeholder={`请输入${noun}标题`}
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Form.Item>

          {isOta && (
            <div className="form-grid">
              <Form.Item label="所属 OTA 平台" htmlFor="announcement-platform" required>
                <Select
                  id="announcement-platform"
                  value={platform}
                  disabled={busy}
                  options={(Object.keys(otaInformationPlatforms) as OtaInformationPlatform[]).map(
                    (key) => ({ value: key, label: otaInformationPlatforms[key] }),
                  )}
                  onChange={setPlatform}
                />
              </Form.Item>
              <Form.Item label="信息来源">
                <Input
                  aria-label="信息来源"
                  maxLength={100}
                  placeholder="如：官方商家公告"
                  value={sourceName}
                  disabled={busy}
                  onChange={(e) => setSourceName(e.target.value)}
                />
              </Form.Item>
              <Form.Item label="原文链接（可选）" style={{ gridColumn: '1 / -1' }}>
                <Input
                  aria-label="原文链接（可选）"
                  maxLength={2048}
                  placeholder="https://…"
                  value={sourceUrl}
                  disabled={busy}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
              </Form.Item>
            </div>
          )}

          <div className="form-grid">
            <Form.Item label="展示开始时间（北京时间，可选）">
              <Input
                type="datetime-local"
                aria-label="展示开始时间"
                value={startsAtInput}
                disabled={busy}
                onChange={(e) => setStartsAtInput(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="展示结束时间（北京时间，可选）">
              <Input
                type="datetime-local"
                aria-label="展示结束时间"
                value={endsAtInput}
                disabled={busy}
                onChange={(e) => setEndsAtInput(e.target.value)}
              />
            </Form.Item>
          </div>

          <Form.Item label="置顶">
            <Switch aria-label="置顶" checked={pinned} disabled={busy} onChange={setPinned} />
          </Form.Item>

          <Form.Item label="正文" required style={{ marginBottom: 0 }}>
            <AnnouncementEditor
              value={body}
              disabled={busy}
              onChange={setBody}
              onBusyChange={setMediaBusy}
            />
          </Form.Item>
        </Form>
      </WorkDrawer>
    </>
  );

  if (isOta) {
    return (
      <Space direction="vertical" size={14} className="module-stack">
        {listContent}
      </Space>
    );
  }

  return (
    <PageShell
      title="系统公告"
      description="编辑图文富文本公告、设置定时上下线并发布给全部酒店商家。"
      actions={
        <Button type="primary" icon={<Icon name="plus" size={14} />} onClick={openCreate}>
          新建公告
        </Button>
      }
    >
      {listContent}
    </PageShell>
  );
}

export default AnnouncementsPage;
