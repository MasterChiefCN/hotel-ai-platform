import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Progress,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { api, getCsrfToken, messageOf } from '../../../packages/client/src';
import {
  otaPlatforms,
  otaScenes,
  type AdminOtaTemplate,
  type OtaConfig,
  type OtaRuleView,
  type OtaRuleConfig,
} from '../../../packages/contracts/src/ota';
import type { GenerationModel } from '../../../packages/contracts/src/generation';
import Announcements, { type AnnouncementDraft } from './announcements';
import { PageHeading } from './ui';
type RuleForm = OtaRuleConfig & {
  key: string;
  platform: keyof typeof otaPlatforms;
  kind: OtaRuleView['kind'];
};
const emptyRule: RuleForm = {
  key: '',
  platform: 'ctrip',
  kind: 'APPEAL',
  title: '',
  sourceUrl: '',
  publishedDate: null,
  effectiveFrom: null,
  effectiveUntil: null,
  content: '',
  guidance: '',
  assetIds: [],
  categories: [],
  examples: [],
};
interface Runs {
  page: number;
  total: number;
  items: {
    id: string;
    userId: string;
    scene: string;
    status: string;
    charged: string;
    errorCode: string | null;
    createdAt: string;
  }[];
}
export default function OtaAdmin() {
  const [templates, setTemplates] = useState<AdminOtaTemplate[]>([]),
    [rules, setRules] = useState<OtaRuleView[]>([]),
    [models, setModels] = useState<GenerationModel[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState('information'),
    [informationDraft, setInformationDraft] = useState<AnnouncementDraft>(),
    [ruleId, setRuleId] = useState<string | null>(),
    [templateId, setTemplateId] = useState<string>(),
    [progress, setProgress] = useState<number>(),
    [sourceDocument, setSourceDocument] = useState<{ name: string; content: string }>(),
    [runs, setRuns] = useState<Runs>(),
    [runPage, setRunPage] = useState(1),
    [runKind, setRunKind] = useState('AI');
  const [ruleForm] = Form.useForm<RuleForm>(),
    [templateForm] = Form.useForm<OtaConfig>();
  const assetIds = Form.useWatch('assetIds', ruleForm) ?? [];
  const selectedRuleKind = Form.useWatch('kind', ruleForm);
  const rule = rules.find((r) => r.id === ruleId),
    template = templates.find((t) => t.id === templateId);
  const ruleKind = rule?.kind ?? selectedRuleKind ?? 'APPEAL';
  async function load() {
    const [t, r, c] = await Promise.all([
      api<AdminOtaTemplate[]>('/admin/ota/templates'),
      api<OtaRuleView[]>('/admin/ota/rules'),
      api<{ models: GenerationModel[] }>('/ota/catalog'),
    ]);
    setTemplates(t);
    setRules(r);
    setModels(c.models);
  }
  async function action(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load().catch((e) => setError(messageOf(e)));
  }, []);
  useEffect(() => {
    if (ruleId === null) ruleForm.setFieldsValue(emptyRule);
    else if (rule) {
      const config = rule.draft ?? rule.versions[0]?.config;
      ruleForm.setFieldsValue({
        ...emptyRule,
        ...config,
        platform: rule.platform,
        kind: rule.kind,
      });
    }
  }, [ruleId, rule?.revision]);
  useEffect(() => {
    if (template) templateForm.setFieldsValue(template.draft ?? template.versions[0]!.config);
  }, [templateId, template?.revision]);
  useEffect(() => {
    if (tab !== 'runs') return;
    let active = true;
    void api<Runs>('/admin/ota/runs?kind=' + runKind + '&page=' + runPage)
      .then((r) => {
        if (active) setRuns(r);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [tab, runPage, runKind]);
  async function upload(file: File) {
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('规则截图不能超过10MiB');
    if (assetIds.length >= 3) throw new Error('每份规则最多三张截图');
    const token = await getCsrfToken();
    setProgress(0);
    try {
      const result = await new Promise<{ id: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/v1/admin/ota/rule-assets');
        xhr.timeout = 60000;
        xhr.setRequestHeader('x-csrf-token', token);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
        };
        xhr.onerror = xhr.ontimeout = () => reject(new Error('截图上传中断，请重试'));
        xhr.onload = () => {
          try {
            const value = JSON.parse(xhr.responseText) as { id: string; message?: string };
            if (xhr.status >= 200 && xhr.status < 300) resolve(value);
            else reject(new Error(value.message ?? '上传失败'));
          } catch {
            reject(new Error('截图上传失败'));
          }
        };
        const data = new FormData();
        data.append('file', file);
        xhr.send(data);
      });
      ruleForm.setFieldValue('assetIds', [...assetIds, result.id]);
      message.success('截图已上传');
    } finally {
      setProgress(undefined);
    }
  }
  async function saveRule() {
    const values = await ruleForm.validateFields();
    const { key, platform, kind, ...config } = values;
    const rows = await api<OtaRuleView[]>(
      ruleId ? '/admin/ota/rules/' + ruleId + '/versions' : '/admin/ota/rules',
      'POST',
      {
        revision: rule?.revision ?? 0,
        ...(!ruleId ? { key, platform, kind } : {}),
        config: {
          ...config,
          publishedDate: config.publishedDate || null,
          effectiveFrom: config.effectiveFrom || null,
          effectiveUntil: config.effectiveUntil || null,
        },
      },
    );
    setRules(rows);
    if (!ruleId)
      setRuleId(
        rows.find(
          (r) => r.platform === platform && r.kind === kind && r.draft?.title === config.title,
        )?.id,
      );
    message.success('草稿已保存');
  }
  return (
    <div className="module-stack">
      <PageHeading
        title="OTA 运营"
        description="发布平台信息，维护AI分析规则、业务模板、长图风格与运行记录。"
        actions={
          <Button onClick={() => void action(load)} loading={busy}>
            刷新
          </Button>
        }
      />
      {error && <Alert type="error" showIcon message={error} />}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'information',
            label: 'OTA平台信息',
            children: (
              <Announcements
                channel="OTA"
                initialDraft={informationDraft}
                onDraftConsumed={() => setInformationDraft(undefined)}
              />
            ),
          },
          {
            key: 'rules',
            label: 'AI规则库',
            children: (
              <Card
                title="规则原文与审核发布"
                extra={
                  <Button
                    type="primary"
                    onClick={() => {
                      ruleForm.resetFields();
                      setRuleId(null);
                    }}
                  >
                    新增规则
                  </Button>
                }
              >
                <Alert
                  type="info"
                  showIcon
                  message="规则仅供AI分析使用。内置v1为用户提供的业务资料，未核验为平台当前官方政策，支持修订或撤下；其他规则仍须核验来源和有效日期后发布。"
                />
                <Table
                  rowKey="id"
                  dataSource={rules}
                  pagination={{ pageSize: 20 }}
                  scroll={{ x: 620 }}
                  columns={[
                    {
                      title: '平台',
                      dataIndex: 'platform',
                      render: (v: keyof typeof otaPlatforms) => otaPlatforms[v],
                    },
                    {
                      title: '类型',
                      dataIndex: 'kind',
                      render: (v: string) =>
                        v === 'NEWS' ? '历史资讯' : v === 'APPEAL' ? '申诉依据' : '报备分类',
                    },
                    {
                      title: '标题',
                      render: (_, r: OtaRuleView) => r.draft?.title ?? r.versions[0]?.config.title,
                    },
                    {
                      title: '状态',
                      render: (_, r: OtaRuleView) => (
                        <Tag>
                          {r.kind === 'NEWS'
                            ? '待整理'
                            : r.enabled
                              ? '已发布'
                              : r.versions.length
                                ? '已撤回'
                                : '草稿'}
                          {r.draft ? ' · 有草稿' : ''}
                        </Tag>
                      ),
                    },
                    {
                      title: '来源',
                      render: (_, r: OtaRuleView) =>
                        r.source ? (
                          <Space direction="vertical" size={2}>
                            <Tag>内置资料 {r.source.version}</Tag>
                            <Button
                              type="link"
                              size="small"
                              onClick={() =>
                                void action(async () => {
                                  setSourceDocument(
                                    await api('/admin/ota/rules/' + r.id + '/source'),
                                  );
                                })
                              }
                            >
                              查看原始资料
                            </Button>
                          </Space>
                        ) : (
                          '管理员添加'
                        ),
                    },
                    {
                      title: '操作',
                      render: (_, r: OtaRuleView) => (
                        <Space wrap>
                          <Button onClick={() => setRuleId(r.id)}>编辑</Button>
                          {r.kind === 'NEWS' && (
                            <Button
                              disabled={busy}
                              onClick={() => {
                                const config = r.draft ?? r.versions[0]?.config;
                                if (!config) return;
                                setInformationDraft({
                                  title: config.title,
                                  content: config.content,
                                  platform: r.platform,
                                  sourceUrl: config.sourceUrl ?? '',
                                });
                                setTab('information');
                              }}
                            >
                              整理为平台信息
                            </Button>
                          )}
                          <Button
                            disabled={busy || !r.draft || r.kind === 'NEWS'}
                            onClick={() =>
                              void action(async () => {
                                setRules(
                                  await api('/admin/ota/rules/' + r.id + '/publish', 'POST', {
                                    revision: r.revision,
                                  }),
                                );
                                message.success('已发布审核版本');
                              })
                            }
                          >
                            发布已审核规则
                          </Button>
                          {r.enabled && (
                            <Button
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  setRules(
                                    await api('/admin/ota/rules/' + r.id + '/withdraw', 'POST', {
                                      revision: r.revision,
                                    }),
                                  );
                                })
                              }
                            >
                              撤回
                            </Button>
                          )}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'templates',
            label: '业务模板',
            children: (
              <Card title="工具配置与不可变发布版本">
                <Table
                  rowKey="id"
                  dataSource={templates}
                  pagination={false}
                  scroll={{ x: 600 }}
                  columns={[
                    {
                      title: '工具',
                      dataIndex: 'scene',
                      render: (v: string) => otaScenes.find((s) => s.id === v)?.name,
                    },
                    {
                      title: '当前名称',
                      render: (_, t: AdminOtaTemplate) => t.versions[0]?.config.name,
                    },
                    {
                      title: '最新版本',
                      render: (_, t: AdminOtaTemplate) =>
                        'v' + t.versions[0]?.version + (t.draft ? ' · 有草稿' : ''),
                    },
                    {
                      title: '启用',
                      render: (_, t: AdminOtaTemplate) => (
                        <Switch
                          checked={t.enabled}
                          disabled={busy}
                          onChange={(enabled) =>
                            void action(async () => {
                              setTemplates(
                                await api('/admin/ota/templates/' + t.id, 'PATCH', {
                                  revision: t.revision,
                                  enabled,
                                }),
                              );
                            })
                          }
                        />
                      ),
                    },
                    {
                      title: '操作',
                      render: (_, t: AdminOtaTemplate) => (
                        <Space wrap>
                          <Button onClick={() => setTemplateId(t.id)}>编辑</Button>
                          <Button
                            disabled={busy || !t.draft}
                            onClick={() =>
                              void action(async () => {
                                setTemplates(
                                  await api('/admin/ota/templates/' + t.id + '/publish', 'POST', {
                                    revision: t.revision,
                                  }),
                                );
                                message.success('模板已发布');
                              })
                            }
                          >
                            发布草稿
                          </Button>
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'layouts',
            label: '长图模板',
            children: (
              <Card title="三套初始版式">
                <Typography.Paragraph>
                  使用原项目 V5
                  透明图层和照片窗口：商务风、情侣风、时尚风。宽1000px，高不超过9000px；支持JPG/PNG，按实际内容省略空模块。
                </Typography.Paragraph>
                <Space wrap>
                  {['商务风', '情侣风', '时尚风'].map((name) => (
                    <Tag key={name}>{name}</Tag>
                  ))}
                </Space>
                <Typography.Paragraph style={{ marginTop: 20 }}>
                  概览最多4张照片，六个正文模块各最多3张，共22张。AI看图数量以所选文本模型配置为准，平台可配置上限30张；模板排版不调用图片模型。
                </Typography.Paragraph>
                <Button
                  onClick={() => {
                    setTab('templates');
                    setTemplateId(templates.find((t) => t.scene === 'listing')?.id);
                  }}
                >
                  配置长图风格与文案模板
                </Button>
              </Card>
            ),
          },
          {
            key: 'runs',
            label: '运行记录',
            children: (
              <Card title="脱敏运行元数据">
                <Space style={{ marginBottom: 16 }}>
                  <Select
                    aria-label="记录类型"
                    value={runKind}
                    onChange={(v) => {
                      setRunKind(v);
                      setRunPage(1);
                    }}
                    options={[
                      { value: 'AI', label: 'AI分析' },
                      { value: 'RENDER', label: '免费排版' },
                    ]}
                  />
                  <Button
                    onClick={() =>
                      void action(async () =>
                        setRuns(await api('/admin/ota/runs?kind=' + runKind + '&page=' + runPage)),
                      )
                    }
                  >
                    刷新记录
                  </Button>
                </Space>
                <Table
                  rowKey="id"
                  dataSource={runs?.items}
                  scroll={{ x: 900 }}
                  pagination={{
                    current: runPage,
                    pageSize: 20,
                    total: runs?.total ?? 0,
                    onChange: setRunPage,
                  }}
                  columns={[
                    { title: '编号', dataIndex: 'id', ellipsis: true },
                    { title: '用户编号', dataIndex: 'userId', ellipsis: true },
                    {
                      title: '用途',
                      dataIndex: 'scene',
                      render: (v: string) => otaScenes.find((s) => s.id === v)?.name ?? v,
                    },
                    { title: '状态', dataIndex: 'status' },
                    { title: '实扣积分', dataIndex: 'charged' },
                    { title: '错误码', dataIndex: 'errorCode' },
                    {
                      title: '创建时间',
                      dataIndex: 'createdAt',
                      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
                    },
                  ]}
                />
                <Typography.Text type="secondary">
                  仅展示请求与费用元数据，不展示用户截图、事件正文或模型提示词。
                </Typography.Text>
              </Card>
            ),
          },
        ]}
      />
      <Modal
        title={ruleId ? '编辑规则' : '新增规则'}
        open={ruleId !== undefined}
        onCancel={() => setRuleId(undefined)}
        width={780}
        destroyOnHidden
        footer={
          <Space>
            <Button onClick={() => setRuleId(undefined)}>关闭</Button>
            <Button type="primary" loading={busy} onClick={() => void action(saveRule)}>
              保存草稿
            </Button>
          </Space>
        }
      >
        <Form
          name="ota-rule"
          form={ruleForm}
          layout="vertical"
          initialValues={emptyRule}
          disabled={busy}
        >
          {rule?.source && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 18 }}
              message={'来源：' + rule.source.name + ' · 内置' + rule.source.version}
              description="本资料未核验为平台当前官方政策。官方发布日期可留空；保存草稿后发布为新的规则版本，原版本及其分析记录保留。"
            />
          )}
          {ruleId === null && (
            <>
              <Form.Item
                label="规则标识"
                name="key"
                rules={[
                  {
                    required: true,
                    pattern: /^[a-z0-9-]{1,60}$/,
                    message: '使用小写字母、数字和连字符',
                  },
                ]}
              >
                <Input />
              </Form.Item>
              <Space align="start" wrap>
                <Form.Item label="适用平台" name="platform">
                  <Select
                    style={{ width: 200 }}
                    options={Object.entries(otaPlatforms).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                </Form.Item>
                <Form.Item label="规则类型" name="kind">
                  <Select
                    style={{ width: 200 }}
                    options={[
                      { value: 'APPEAL', label: '申诉判定依据' },
                      { value: 'INCIDENT', label: '异常报备分类' },
                    ]}
                  />
                </Form.Item>
              </Space>
            </>
          )}
          {rule && rule.versions.length > 0 && (
            <Form.Item label="历史版本（载入为编辑内容）">
              <Select
                allowClear
                placeholder="查看历史版本"
                options={rule.versions.map((v) => ({
                  value: v.id,
                  label:
                    'v' + v.version + ' · ' + new Date(v.createdAt).toLocaleDateString('zh-CN'),
                }))}
                onChange={(id) => {
                  const v = rule.versions.find((v) => v.id === id);
                  if (v) ruleForm.setFieldsValue(v.config);
                }}
              />
            </Form.Item>
          )}
          <Form.Item label="规则标题" name="title" rules={[{ required: true, max: 100 }]}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item label="来源链接（或上传原文截图）" name="sourceUrl">
            <Input placeholder="https://..." />
          </Form.Item>
          <Space align="start" wrap>
            <Form.Item label="发布日期" name="publishedDate">
              <Input type="date" />
            </Form.Item>
            <Form.Item label="生效日期" name="effectiveFrom">
              <Input type="date" />
            </Form.Item>
            <Form.Item label="失效日期（可选）" name="effectiveUntil">
              <Input type="date" />
            </Form.Item>
          </Space>
          <Form.Item
            label="规则原文与分类条件"
            name="content"
            rules={[{ required: true, max: 6000 }]}
          >
            <Input.TextArea rows={8} maxLength={6000} showCount />
          </Form.Item>
          <Form.Item
            label="审核后的解读 / AI分析依据"
            name="guidance"
            extra="业务规则传入模型的依据最多3000字，必须完整保留适用条件与证据要求。"
            rules={[{ max: 3000 }]}
          >
            <Input.TextArea rows={5} maxLength={3000} showCount />
          </Form.Item>
          <Form.Item
            label={ruleKind === 'INCIDENT' ? '审核后的报备分类' : '参考分类（选填）'}
            name="categories"
            extra={
              ruleKind === 'INCIDENT'
                ? '异常报备使用这里列出的分类，请核对对应条件。'
                : '供差评分析参考，AI建议的申诉分类无需与此处名称完全一致。'
            }
          >
            <Select mode="tags" tokenSeparators={['，', ';']} placeholder="填写分类名称并按回车" />
          </Form.Item>
          <Form.Item name="assetIds" hidden>
            <Select mode="multiple" />
          </Form.Item>
          <details style={{ marginBottom: 20 }}>
            <summary>场景参考案例（仅辅助分析，不是本次事件事实）</summary>
            <Form.List name="examples">
              {(fields, { add, remove }) => (
                <>
                  <div style={{ maxHeight: 360, overflowY: 'auto', paddingRight: 8 }}>
                    {fields.map((field) => (
                      <Card
                        key={field.key}
                        size="small"
                        style={{ marginTop: 12 }}
                        title={'案例 ' + (field.name + 1)}
                        extra={
                          <Button type="text" onClick={() => remove(field.name)}>
                            移除案例
                          </Button>
                        }
                      >
                        <Form.Item
                          name={[field.name, 'id']}
                          label="案例编号"
                          rules={[{ required: true, max: 30 }]}
                        >
                          <Input maxLength={30} />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, 'input']}
                          label="场景描述"
                          rules={[{ required: true, max: 500 }]}
                        >
                          <Input.TextArea rows={2} maxLength={500} />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, 'category']}
                          label="参考分类"
                          rules={[{ required: true, max: 100 }]}
                        >
                          <Input maxLength={100} />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, 'guidance']}
                          label="分析要点与待准备材料"
                          rules={[{ required: true, max: 1000 }]}
                        >
                          <Input.TextArea rows={3} maxLength={1000} />
                        </Form.Item>
                      </Card>
                    ))}
                  </div>
                  <Button
                    style={{ marginTop: 12 }}
                    disabled={fields.length >= 50}
                    onClick={() => add({ id: '', input: '', category: '', guidance: '' })}
                  >
                    添加参考案例
                  </Button>
                </>
              )}
            </Form.List>
          </details>
          <Form.Item label="规则截图（最多3张）">
            <input
              aria-label="上传规则截图"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy || progress !== undefined || assetIds.length >= 3}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void action(() => upload(file));
              }}
            />
            {progress !== undefined && <Progress percent={progress} size="small" />}
            <Space wrap style={{ marginTop: 10 }}>
              {assetIds.map((id: string, i: number) => (
                <Space key={id}>
                  <Button
                    onClick={() =>
                      void action(async () => {
                        const result = await api<{ url: string }>('/admin/ota/rule-assets/' + id);
                        window.open(result.url, '_blank', 'noopener,noreferrer');
                      })
                    }
                  >
                    截图{i + 1}
                  </Button>
                  <Button
                    onClick={() =>
                      ruleForm.setFieldValue(
                        'assetIds',
                        assetIds.filter((v: string) => v !== id),
                      )
                    }
                  >
                    移除引用
                  </Button>
                </Space>
              ))}
            </Space>
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={sourceDocument?.name ?? '内置来源资料'}
        open={!!sourceDocument}
        width={900}
        onCancel={() => setSourceDocument(undefined)}
        footer={<Button onClick={() => setSourceDocument(undefined)}>关闭资料</Button>}
      >
        <Typography.Paragraph type="secondary">
          用户提供的第一版业务资料，未核验为平台当前官方政策。原文用于追溯，实际分析使用对应规则的发布版本。
        </Typography.Paragraph>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: '65vh',
            overflow: 'auto',
            fontFamily: 'inherit',
          }}
        >
          {sourceDocument?.content}
        </pre>
      </Modal>
      <Modal
        title="编辑OTA业务模板"
        open={!!templateId}
        onCancel={() => setTemplateId(undefined)}
        width={760}
        destroyOnHidden
        footer={
          <Space>
            <Button onClick={() => setTemplateId(undefined)}>关闭</Button>
            <Button
              type="primary"
              loading={busy}
              onClick={() =>
                void action(async () => {
                  const config = await templateForm.validateFields();
                  setTemplates(
                    await api('/admin/ota/templates/' + templateId + '/versions', 'POST', {
                      revision: template!.revision,
                      config,
                    }),
                  );
                  message.success('模板草稿已保存');
                })
              }
            >
              保存草稿
            </Button>
          </Space>
        }
      >
        <Form form={templateForm} layout="vertical" disabled={busy}>
          <Form.Item label="名称" name="name" rules={[{ required: true, max: 40 }]}>
            <Input />
          </Form.Item>
          <Form.Item label="说明" name="description" rules={[{ max: 200 }]}>
            <Input />
          </Form.Item>
          <Form.Item label="业务指令" name="prompt" rules={[{ required: true, max: 1800 }]}>
            <Input.TextArea rows={12} maxLength={1800} showCount />
          </Form.Item>
          <Form.Item label="默认文本模型" name="defaultModelId">
            <Select
              allowClear
              onClear={() => templateForm.setFieldValue('defaultModelId', null)}
              options={models.map((m) => ({ value: m.id, label: m.name }))}
            />
          </Form.Item>
          <Form.Item
            label="可用长图风格"
            name="styles"
            rules={[{ required: true, type: 'array', min: 1 }]}
          >
            <Checkbox.Group
              options={[
                { value: 'business', label: '商务风' },
                { value: 'couple', label: '情侣风' },
                { value: 'fashion', label: '时尚风' },
              ]}
            />
          </Form.Item>
          <Typography.Text type="secondary">
            发布后新增版本；历史记录继续使用原模板和规则快照。
          </Typography.Text>
        </Form>
      </Modal>
    </div>
  );
}
