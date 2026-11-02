import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { agentTools, agentStates, type AgentConfig } from '../../../packages/contracts/src/agent';
import type { GenerationModel } from '../../../packages/contracts/src/generation';
import AgentSearchSettings from './agent-search';
type Settings = {
  revision: number;
  draft: AgentConfig;
  currentVersionId: string | null;
  versions: { id: string; version: number; config: AgentConfig; createdAt: string }[];
  models: GenerationModel[];
};
type Run = {
  id: string;
  userId: string;
  taskId: string;
  status: string;
  turnCount: number;
  toolCount: number;
  imageCount: number;
  errorCode: string | null;
  createdAt: string;
};
const names: Record<string, string> = {
  read_profile: '读取酒店资料',
  find_materials: '查找本人素材',
  read_creation: '读取创作版本',
  generate_copy: '生成文案',
  revise_copy: '调整文案',
  generate_image: '生成图片',
  revise_image: '调整图片',
  get_job_result: '查询原请求',
  update_profile: '更新酒店资料',
  update_preferences: '更新创作偏好',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
};
export default function AgentAdmin() {
  const [data, setData] = useState<Settings>(),
    [runs, setRuns] = useState<Run[]>([]),
    [page, setPage] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState(false);
  const [form] = Form.useForm<AgentConfig>();
  useEffect(() => {
    let alive = true;
    void api<Settings>('/admin/agent/settings')
      .then((v) => {
        if (alive) {
          setData(v);
          form.setFieldsValue(v.draft);
        }
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    void api<Run[]>('/admin/agent/runs?page=' + page)
      .then((v) => {
        if (alive) setRuns(v);
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, [page]);
  async function save(publish = false) {
    if (!data || busy) return;
    setBusy(true);
    setError('');
    try {
      const values = await form.validateFields();
      const config = {
        ...values,
        plannerModelId: values.plannerModelId ?? null,
        copyModelId: values.copyModelId ?? null,
        imageModelId: values.imageModelId ?? null,
      };
      const value = await api<Settings>(
        publish ? '/admin/agent/publish' : '/admin/agent/settings',
        publish ? 'POST' : 'PATCH',
        { revision: data.revision, config },
      );
      setData(value);
      form.setFieldsValue(value.draft);
      setNotice(publish ? '助手配置已发布' : '草稿已保存');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const modelOptions = (kind: string) =>
    data?.models.filter((m) => m.kind === kind).map((m) => ({ label: m.name, value: m.id })) ?? [];
  return (
    <>
      {error && <Alert type="error" showIcon message={error} />}{' '}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Tabs
        defaultActiveKey="settings"
        items={[
          {
            key: 'settings',
            label: '助手配置',
            children: (
              <Card
                title="智能助手 · Pi Agent Core"
                extra={
                  data?.currentVersionId ? (
                    <Tag color="success">已有发布版本</Tag>
                  ) : (
                    <Tag>尚未发布</Tag>
                  )
                }
              >
                <p className="muted">
                  规划与生成使用现有渠道、实际用量和积分规则。规划模型需要支持工具调用；启用前请验证所选渠道能力。
                </p>
                <Form form={form} layout="vertical" disabled={busy} initialValues={{}}>
                  <Form.Item name="enabled" label="启用智能助手" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <div className="form-grid">
                    <Form.Item name="plannerModelId" label="规划模型">
                      <Select options={modelOptions('text')} placeholder="选择文本模型" />
                    </Form.Item>
                    <Form.Item name="copyModelId" label="文案模型">
                      <Select
                        options={modelOptions('text')}
                        allowClear
                        onClear={() => form.setFieldValue('copyModelId', null)}
                        placeholder="选择文案模型"
                      />
                    </Form.Item>
                    <Form.Item name="imageModelId" label="图片模型">
                      <Select
                        options={modelOptions('image-generation')}
                        allowClear
                        onClear={() => form.setFieldValue('imageModelId', null)}
                        placeholder="选择图片模型"
                      />
                    </Form.Item>
                  </div>
                  <Form.Item name="instructions" label="助手职责与风格" rules={[{ max: 2500 }]}>
                    <Input.TextArea rows={6} maxLength={2500} />
                  </Form.Item>
                  <Form.Item name="tools" label="开放的业务工具">
                    <Checkbox.Group
                      options={agentTools.map((value) => ({ label: names[value], value }))}
                    />
                  </Form.Item>
                  <div className="form-grid">
                    {[
                      ['maxTurns', '每批次规划轮数', 1, 20],
                      ['maxTools', '每批次工具次数', 1, 30],
                      ['maxImages', '每批次图片次数', 0, 3],
                      ['maxMinutes', '批次调度时限（分钟）', 1, 15],
                    ].map(([name, label, min, max]) => (
                      <Form.Item key={String(name)} name={String(name)} label={label as string}>
                        <InputNumber min={Number(min)} max={Number(max)} />
                      </Form.Item>
                    ))}
                  </div>
                  <Space wrap>
                    <Button type="primary" loading={busy} onClick={() => void save()}>
                      保存草稿
                    </Button>
                    <Button loading={busy} onClick={() => void save(true)}>
                      发布配置
                    </Button>
                    <Button onClick={() => setPreview(!preview)}>预览指令</Button>
                  </Space>
                  {preview && (
                    <pre
                      style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 24 }}
                    >
                      {form.getFieldValue('instructions') as string}
                    </pre>
                  )}
                </Form>
                <h3 style={{ marginTop: 28 }}>发布历史</h3>
                {data?.versions.map((v) => (
                  <p key={v.id}>
                    V{v.version} ·{' '}
                    {new Date(v.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} ·{' '}
                    {v.config.enabled ? '启用' : '停用'}
                  </p>
                ))}
              </Card>
            ),
          },
          { key: 'search', label: '联网搜索', children: <AgentSearchSettings /> },
          {
            key: 'runs',
            label: '运行记录',
            children: (
              <Card
                title="任务状态"
                extra={
                  <Button
                    onClick={() => {
                      void api<Run[]>('/admin/agent/runs?page=' + page)
                        .then(setRuns)
                        .catch((e) => setError(messageOf(e)));
                    }}
                  >
                    刷新记录
                  </Button>
                }
              >
                <Table
                  rowKey="id"
                  dataSource={runs}
                  pagination={false}
                  scroll={{ x: 900 }}
                  columns={[
                    { title: '任务编号', dataIndex: 'taskId' },
                    { title: '用户编号', dataIndex: 'userId' },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      render: (s: string) => agentStates[s] ?? s,
                    },
                    {
                      title: '规划 / 工具 / 图片',
                      render: (_, r: Run) => `${r.turnCount} / ${r.toolCount} / ${r.imageCount}`,
                    },
                    { title: '说明', dataIndex: 'errorCode' },
                  ]}
                />
                <Space style={{ marginTop: 20 }}>
                  <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                    上一页
                  </Button>
                  <span>第 {page} 页</span>
                  <Button disabled={runs.length < 20} onClick={() => setPage(page + 1)}>
                    下一页
                  </Button>
                  <a href="#channels">前往渠道与模型进行超时核对 →</a>
                </Space>
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
