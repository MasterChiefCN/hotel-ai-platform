import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  adminCallLogPageSize,
  type AdminCallLogDetail,
  type AdminCallLogFeature,
  type AdminCallLogItem,
  type AdminCallLogPage,
  type AdminCallLogRange,
  type AdminCallLogStatusGroup,
} from '../../../../../packages/contracts/src/admin-call-logs';
import { otaScenes } from '../../../../../packages/contracts/src/ota';
import { CopyableId } from '../../design-system/components/CopyableId';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge, type StatusTone } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime, formatInteger } from '../../shared/format';
import './call-logs.css';

const featureLabels: Record<AdminCallLogFeature, string> = {
  assistant: '智能助手',
  image: '视图工厂 · 生图',
  video: '视图工厂 · 视频',
  ota: 'OTA 分析',
  generation: '通用生成',
};

function formatOtaScene(scene: string) {
  return (
    otaScenes.find(({ id }) => id === scene)?.name ?? (scene === 'campaign' ? '活动分析' : scene)
  );
}

function featureLabel(row: AdminCallLogItem) {
  return row.feature === 'ota' && row.otaScene
    ? `OTA · ${formatOtaScene(row.otaScene)}`
    : featureLabels[row.feature];
}

const statuses: Record<string, [label: string, tone: StatusTone]> = {
  PENDING: ['排队中', 'neutral'],
  QUEUED: ['排队中', 'neutral'],
  FOLLOWUP: ['等待前序任务', 'neutral'],
  RUNNING: ['运行中', 'warning'],
  WAITING: ['等待处理', 'warning'],
  WAITING_INPUT: ['等待补充', 'warning'],
  WAITING_TOOL: ['等待工具', 'warning'],
  WAITING_APPROVAL: ['等待确认', 'warning'],
  SUCCEEDED: ['成功', 'success'],
  FAILED: ['失败', 'error'],
  PARTIAL: ['部分完成', 'warning'],
  UNKNOWN: ['待核对', 'warning'],
  RECONCILIATION: ['待核对', 'warning'],
  STOPPED: ['已停止', 'neutral'],
  CANCELLED: ['已取消', 'neutral'],
  EMPTY: ['无结果', 'neutral'],
};

type FeatureTab = 'all' | 'studio' | 'assistant' | 'ota' | 'generation';
type Filters = {
  tab: FeatureTab;
  kind: 'studio' | 'image' | 'video';
  status: 'all' | AdminCallLogStatusGroup;
  range: AdminCallLogRange;
  search: string;
  page: number;
};

const defaultFilters: Filters = {
  tab: 'all',
  kind: 'studio',
  status: 'all',
  range: '7',
  search: '',
  page: 1,
};

const featureTabs: { key: FeatureTab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'studio', label: '视图工厂' },
  { key: 'assistant', label: '智能助手' },
  { key: 'ota', label: 'OTA 运营' },
  { key: 'generation', label: '通用生成' },
];

const rangeOptions: { value: AdminCallLogRange; label: string }[] = [
  { value: '1', label: '近 24 小时' },
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: 'all', label: '全部时间' },
];

const statusOptions: { value: Filters['status']; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'processing', label: '处理中' },
  { value: 'succeeded', label: '成功' },
  { value: 'failed', label: '失败' },
  { value: 'attention', label: '待核对或部分完成' },
  { value: 'stopped', label: '已停止或取消' },
];

const kindOptions: { value: Filters['kind']; label: string }[] = [
  { value: 'studio', label: '全部创作' },
  { value: 'image', label: '生图' },
  { value: 'video', label: '视频' },
];

function CallStatus({ status }: { status: string }) {
  const [label, tone] = statuses[status] ?? ['状态未知', 'neutral'];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

function CallLogDetails({ row }: { row: AdminCallLogItem }) {
  const [data, setData] = useState<AdminCallLogDetail>();
  const assistantRun = data?.assistantRun;
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const request = useRef<{
    path: string;
    revision: number;
    result: Promise<AdminCallLogDetail>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const path = `/admin/call-logs/${row.source}/${row.id}`;
    if (request.current?.path !== path || request.current.revision !== revision) {
      request.current = { path, revision, result: api<AdminCallLogDetail>(path) };
    }
    request.current.result.then(
      (detail) => {
        if (active) setData(detail);
      },
      (failure: unknown) => {
        if (active) setError(messageOf(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [row.id, row.source, revision]);

  return (
    <div className="module-stack">
      <Descriptions bordered size="small" column={1}>
        <Descriptions.Item label="调用用户">
          {row.displayName ? `${row.displayName} · ${row.username}` : row.username}
        </Descriptions.Item>
        <Descriptions.Item label="调用时间">{formatBeijingTime(row.createdAt)}</Descriptions.Item>
        <Descriptions.Item label="状态">
          <CallStatus status={row.status} />
        </Descriptions.Item>
        <Descriptions.Item label="实扣积分">{row.charged}</Descriptions.Item>
        <Descriptions.Item label={row.source === 'assistant' ? '批次编号' : '请求编号'}>
          <CopyableId value={row.id} />
        </Descriptions.Item>
        {row.taskId && (
          <Descriptions.Item label="任务编号">
            <CopyableId value={row.taskId} />
          </Descriptions.Item>
        )}
        {assistantRun && (
          <>
            <Descriptions.Item label="轮次">{assistantRun.turnCount} 轮</Descriptions.Item>
            <Descriptions.Item label="工具次数">{assistantRun.toolCount} 次</Descriptions.Item>
            <Descriptions.Item label="出图张数">{assistantRun.imageCount} 张</Descriptions.Item>
            <Descriptions.Item label="加载技能">
              {assistantRun.skills.length ? (
                <Space size={4} wrap>
                  {assistantRun.skills.map(({ name }, index) => (
                    <Tag key={`${name}-${index}`}>{name}</Tag>
                  ))}
                </Space>
              ) : (
                '未加载'
              )}
            </Descriptions.Item>
          </>
        )}
      </Descriptions>
      {error ? (
        <Alert
          showIcon
          type="error"
          message={error}
          action={
            <Button
              size="small"
              onClick={() => {
                setError('');
                setRevision((value) => value + 1);
              }}
            >
              重试
            </Button>
          }
        />
      ) : !data ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载调用详情…</span>
        </div>
      ) : (
        <>
          {data.errorCode && (
            <Alert
              showIcon
              type="warning"
              message={
                <>
                  错误码 <code>{data.errorCode}</code>
                </>
              }
            />
          )}
          {data.requests.map((request) => (
            <Card
              key={request.id}
              size="small"
              title={request.model}
              extra={<CallStatus status={request.status} />}
            >
              <div className="module-stack">
                <Descriptions size="small" column={1}>
                  {row.source === 'assistant' && (
                    <Descriptions.Item label="请求编号">
                      <CopyableId value={request.id} />
                    </Descriptions.Item>
                  )}
                  {row.source === 'assistant' && request.otaScene && (
                    <Descriptions.Item label="OTA 场景">
                      {formatOtaScene(request.otaScene)}
                    </Descriptions.Item>
                  )}
                  <Descriptions.Item label="提交时间">
                    {formatBeijingTime(request.createdAt)}
                  </Descriptions.Item>
                  <Descriptions.Item label="完成时间">
                    {request.completedAt ? formatBeijingTime(request.completedAt) : '—'}
                  </Descriptions.Item>
                  <Descriptions.Item label="实扣积分">{request.charged}</Descriptions.Item>
                  {row.source === 'assistant' && request.errorCode && (
                    <Descriptions.Item label="错误码">
                      <code>{request.errorCode}</code>
                    </Descriptions.Item>
                  )}
                </Descriptions>
                {request.attempts.map((attempt) => (
                  <div className="call-log-attempt" key={attempt.sequence}>
                    <div className="call-log-attempt-heading">
                      <strong>
                        {attempt.channel} · {attempt.model}
                      </strong>
                      <CallStatus status={attempt.status} />
                    </div>
                    <div className="call-log-attempt-data muted">
                      {attempt.latencyMs !== null && (
                        <span>耗时 {formatInteger(String(attempt.latencyMs))} ms</span>
                      )}
                      {attempt.inputTokens !== null && (
                        <span>输入 {formatInteger(attempt.inputTokens)} Token</span>
                      )}
                      {attempt.outputTokens !== null && (
                        <span>输出 {formatInteger(attempt.outputTokens)} Token</span>
                      )}
                      {attempt.imageCount !== null && <span>出图 {attempt.imageCount} 张</span>}
                      {attempt.errorCode && <code>{attempt.errorCode}</code>}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
          {data.searches.length > 0 && (
            <Card size="small" title="联网搜索">
              {data.searches.map((search) => (
                <div key={search.id} className="call-log-attempt">
                  <div className="call-log-attempt-heading">
                    <span>{formatBeijingTime(search.createdAt)}</span>
                    <CallStatus status={search.status} />
                  </div>
                  <div className="call-log-attempt-data muted">
                    <span>实扣 {search.charged} 积分</span>
                    {search.errorCode && <code>{search.errorCode}</code>}
                  </div>
                </div>
              ))}
            </Card>
          )}
          {data.requests.length === 0 && data.searches.length === 0 && (
            <p className="muted">暂无模型或联网搜索调用明细。</p>
          )}
        </>
      )}
    </div>
  );
}

export default function CallLogsPage() {
  const [filters, setFilters] = useState(defaultFilters);
  const [searchText, setSearchText] = useState('');
  const [data, setData] = useState<AdminCallLogPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<AdminCallLogItem | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const search = searchText.trim();
      setFilters((previous) =>
        previous.search === search ? previous : { ...previous, search, page: 1 },
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(filters.page),
      search: filters.search,
      feature: filters.tab === 'studio' ? filters.kind : filters.tab,
      status: filters.status,
      range: filters.range,
    });
    setLoading(true);
    setError('');
    api<AdminCallLogPage>(`/admin/call-logs?${params}`).then(
      (result) => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(result.total / adminCallLogPageSize));
        if (filters.page > lastPage) {
          setFilters((previous) => ({ ...previous, page: lastPage }));
          return;
        }
        setData(result);
        setLoading(false);
      },
      (failure: unknown) => {
        if (!active) return;
        setData(undefined);
        setError(messageOf(failure));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [filters, revision]);

  function filter(change: Partial<Omit<Filters, 'page'>>) {
    setFilters((previous) => ({ ...previous, ...change, page: 1 }));
  }

  return (
    <PageShell
      title="AI 调用日志"
      description="查看全站调用用户、时间、任务状态与实扣积分。时间以北京时间显示。"
      actions={
        <Button
          icon={<Icon name="refresh" size={15} />}
          loading={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          刷新
        </Button>
      }
    >
      <dl className="call-log-summary" aria-label="当前筛选统计" aria-live="polite">
        <div>
          <dt>调用用户</dt>
          <dd>{data ? formatInteger(String(data.uniqueUsers)) : '—'}</dd>
        </div>
        <div>
          <dt>调用记录</dt>
          <dd>{data ? formatInteger(String(data.total)) : '—'}</dd>
        </div>
        <div>
          <dt>失败记录</dt>
          <dd>{data ? formatInteger(String(data.failed)) : '—'}</dd>
        </div>
      </dl>
      <Card className="call-log-list">
        <Tabs
          activeKey={filters.tab}
          items={featureTabs}
          onChange={(tab) => {
            const selectedTab = featureTabs.find(({ key }) => key === tab);
            if (selectedTab) filter({ tab: selectedTab.key, kind: 'studio' });
          }}
        />
        <div className="call-log-filters">
          <Input
            className="call-log-search"
            allowClear
            maxLength={100}
            aria-label="用户名或任务编号"
            placeholder="搜索用户名或任务编号"
            prefix={<Icon name="search" size={14} />}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
          {filters.tab === 'studio' && (
            <Select
              aria-label="创作类型"
              virtual={false}
              value={filters.kind}
              options={kindOptions}
              onChange={(kind) => filter({ kind })}
            />
          )}
          <Select
            aria-label="任务状态"
            virtual={false}
            value={filters.status}
            options={statusOptions}
            onChange={(status) => filter({ status })}
          />
          <Select
            aria-label="时间范围"
            virtual={false}
            value={filters.range}
            options={rangeOptions}
            onChange={(range) => filter({ range })}
          />
          <Button
            onClick={() => {
              setSearchText('');
              setFilters(defaultFilters);
            }}
          >
            重置
          </Button>
        </div>
        {error && <Alert showIcon type="error" message={error} />}
        <Table<AdminCallLogItem>
          rowKey={(row) => `${row.source}:${row.id}`}
          loading={loading}
          tableLayout="fixed"
          scroll={{ x: 780 }}
          dataSource={data?.items ?? []}
          pagination={{
            current: filters.page,
            total: data?.total ?? 0,
            pageSize: adminCallLogPageSize,
            showSizeChanger: false,
            showTotal: (total) => `共 ${total} 条`,
            onChange: (page) => setFilters((previous) => ({ ...previous, page })),
          }}
          locale={{ emptyText: '没有符合条件的调用记录' }}
          columns={[
            {
              title: '调用时间',
              key: 'createdAt',
              width: '21%',
              render: (_, row) => formatBeijingTime(row.createdAt),
            },
            {
              title: '调用用户',
              key: 'user',
              width: '22%',
              render: (_, row) => (
                <div className="call-log-user">
                  <strong>{row.username}</strong>
                  {row.displayName && row.displayName !== row.username && (
                    <span className="muted">{row.displayName}</span>
                  )}
                </div>
              ),
            },
            {
              title: '功能',
              key: 'feature',
              width: '21%',
              render: (_, row) => featureLabel(row),
            },
            {
              title: '状态',
              key: 'status',
              width: '16%',
              render: (_, row) => <CallStatus status={row.status} />,
            },
            { title: '实扣积分', dataIndex: 'charged', width: '11%', align: 'right' },
            {
              title: '操作',
              key: 'actions',
              width: '9%',
              align: 'right',
              render: (_, row) => (
                <Button
                  type="link"
                  size="small"
                  onClick={() => setSelected(row)}
                  aria-label={`查看 ${row.username} 的调用详情`}
                >
                  详情
                </Button>
              ),
            },
          ]}
        />
      </Card>
      <WorkDrawer
        title={selected ? featureLabel(selected) + ' · 调用详情' : '调用详情'}
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        width={520}
      >
        {selected && <CallLogDetails key={`${selected.source}:${selected.id}`} row={selected} />}
      </WorkDrawer>
    </PageShell>
  );
}
