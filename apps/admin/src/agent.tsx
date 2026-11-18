import { useGenerationLimits } from './use-generation-limits';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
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
import AgentSkillsAdmin from './agent-skills';
import { capabilityLabels } from '../../../packages/contracts/src/agent-capabilities';
type Settings = {
  revision: number;
  draft: AgentConfig;
  currentVersionId: string | null;
  versions: { id: string; version: number; config: AgentConfig; createdAt: string }[];
  models: GenerationModel[];
};
type Run = {
  skills: { name: string; version: number }[];
  deliveryCount: number;
  completedCount: number;
  charged: string;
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
type FeedbackStats = {
  total: number;
  ratings: Record<string, number>;
  reasons: Record<string, number>;
  skills: { skillId: string; name: string; count: number }[];
};
const names: Record<string, string> = {
  ...capabilityLabels,
  read_profile: '读取酒店资料',
  find_materials: '查找本人素材',
  read_creation: '读取创作版本',
  generate_image: '生成图片',
  revise_image: '调整图片',
  get_job_result: '查询原请求',
  update_profile: '更新酒店资料',
  update_preferences: '更新创作偏好',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
};
export default function AgentAdmin() {
  const limits = useGenerationLimits();
  const [data, setData] = useState<Settings>(),
    [runs, setRuns] = useState<Run[]>([]),
    [page, setPage] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState(false),
    [feedback, setFeedback] = useState<FeedbackStats>();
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
  useEffect(() => {
    void api<FeedbackStats>('/admin/agent/feedback')
      .then(setFeedback)
      .catch((e) => setError(messageOf(e)));
  }, []);
  async function save(publish = false) {
    if (!data || busy) return;
    setBusy(true);
    setError('');
    try {
      const values = await form.validateFields();
      const config = { ...values, plannerModelId: null, imageModelId: null };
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
                  规划与生成使用全平台统一配置及原积分规则。文本模型需要支持工具调用和图片输入；启用前请验证渠道能力。
                </p>
                <Form form={form} layout="vertical" disabled={busy} initialValues={{}}>
                  <Form.Item name="enabled" label="启用智能助手" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <p>统一使用“渠道与模型”中配置的全平台文本模型和图片模型。</p>
                  <Form.Item
                    name="instructions"
                    label="助手职责与风格"
                    rules={[{ max: limits?.systemPromptChars ?? undefined }]}
                  >
                    <Input.TextArea rows={6} maxLength={limits?.systemPromptChars ?? undefined} />
                  </Form.Item>
                  <Form.Item name="tools" label="开放的业务工具">
                    <Checkbox.Group
                      options={agentTools.map((value) => ({ label: names[value], value }))}
                    />
                  </Form.Item>
                  <div className="form-grid">
                    {[
                      ['maxTurns', '每批次规划轮数', 1],
                      ['maxTools', '每批次工具次数', 1],
                      ['maxImages', '每批次图片次数', 0],
                      ['maxMinutes', '批次调度时限（分钟）', 1],
                      ['maxSkills', '每批次最多加载技能', 1],
                    ].map(([name, label, min]) => (
                      <Form.Item key={String(name)} name={String(name)} label={label as string}>
                        <InputNumber min={Number(min)} precision={0} />
                      </Form.Item>
                    ))}
                  </div>
                  <Form.Item name="maxSkillChars" label="每批次技能正文合计字符上限（留空不限制）">
                    <InputNumber min={1} precision={0} />
                  </Form.Item>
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
          { key: 'skills', label: '技能管理', children: <AgentSkillsAdmin /> },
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
                    {
                      title: '技能版本',
                      render: (_, r: Run) =>
                        r.skills.map((s) => `${s.name} V${s.version}`).join('、') || '通用能力',
                    },
                    {
                      title: '交付',
                      render: (_, r: Run) => `${r.completedCount}/${r.deliveryCount}`,
                    },
                    { title: '模型积分', dataIndex: 'charged' },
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
          {
            key: 'feedback',
            label: '效果反馈',
            children: (
              <Card
                title="助手效果反馈"
                extra={
                  <Button
                    onClick={() => {
                      void api<FeedbackStats>('/admin/agent/feedback')
                        .then(setFeedback)
                        .catch((e) => setError(messageOf(e)));
                    }}
                  >
                    刷新
                  </Button>
                }
              >
                <p className="muted">
                  用户在任务完成后提交的匿名体验反馈，帮助调整技能匹配和交付质量。
                </p>
                <Space wrap>
                  <Tag color="blue">反馈总数 {feedback?.total ?? 0}</Tag>
                  <Tag color="green">有帮助 {feedback?.ratings.helpful ?? 0}</Tag>
                  <Tag color="orange">需要改进 {feedback?.ratings.not_helpful ?? 0}</Tag>
                </Space>
                <h3 style={{ marginTop: 24 }}>改进原因</h3>
                {Object.entries(feedback?.reasons ?? {}).map(([reason, count]) => (
                  <p key={reason}>
                    {reason} · {count} 次
                  </p>
                ))}
                {!Object.keys(feedback?.reasons ?? {}).length && (
                  <p className="muted">暂无负向反馈。</p>
                )}
                <h3 style={{ marginTop: 24 }}>关联技能</h3>
                {feedback?.skills.map((skill) => (
                  <p key={skill.skillId}>
                    {skill.name || '未命名技能'} · {skill.count} 次反馈任务
                  </p>
                ))}
                {!feedback?.skills.length && <p className="muted">暂无技能关联数据。</p>}
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
