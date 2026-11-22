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
  Spin,
  Switch,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import { agentTools, type AgentConfig } from '../../../../../packages/contracts/src/agent';
import type { GenerationModel } from '../../../../../packages/contracts/src/generation';
import { PageShell } from '../../design-system/components/PageShell';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';
import { AgentFeedbackTab } from './AgentFeedbackTab';
import { AgentRunsTab } from './AgentRunsTab';
import { AgentSearchTab } from './AgentSearchTab';
import { AgentSkillsTab } from './AgentSkillsTab';
import { AgentStartersTab } from './AgentStartersTab';

interface AdminAgentSettingsResponse {
  revision: number;
  draft: AgentConfig;
  currentVersionId: string | null;
  versions: { id: string; version: number; config: AgentConfig; createdAt: string }[];
  models: GenerationModel[];
}

const TOOL_LABELS: Record<(typeof agentTools)[number], string> = {
  read_profile: '读取酒店资料',
  find_materials: '检索个人素材',
  read_creation: '查看已生成作品',
  generate_image: '生成新图片（提案后执行）',
  revise_image: '改图调整（提案后执行）',
  get_job_result: '读取异步生图结果',
  update_profile: '保存酒店资料',
  update_preferences: '保存创作偏好',
  web_search: '联网搜索（DeepSeek）',
  read_webpage: '阅读搜索来源网页',
  analyze_ota: 'OTA 运营分析',
  read_ota: '读取 OTA 版本',
  render_ota: '免费生成 OTA 长图',
};

export type AgentSubTab = 'settings' | 'starters' | 'search' | 'skills' | 'runs' | 'feedback';

export function AgentPage({
  subTab,
  onSubTabChange,
}: {
  subTab?: string;
  onSubTabChange?: (sub: string) => void;
}) {
  const activeTab: AgentSubTab =
    subTab === 'starters' ||
    subTab === 'search' ||
    subTab === 'skills' ||
    subTab === 'runs' ||
    subTab === 'feedback'
      ? subTab
      : 'settings';

  const [data, setData] = useState<AdminAgentSettingsResponse>();
  const [config, setConfig] = useState<AgentConfig>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadSettings() {
    setLoading(true);
    setError('');
    try {
      const res = await api<AdminAgentSettingsResponse>('/admin/agent/settings');
      setData(res);
      setConfig(res.draft);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function save(publish: boolean) {
    if (!data || !config) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<AdminAgentSettingsResponse>(
        publish ? '/admin/agent/publish' : '/admin/agent/settings',
        publish ? 'POST' : 'PATCH',
        {
          revision: data.revision,
          config,
        },
      );
      setData(res);
      setConfig(res.draft);
      toast.success(publish ? '助手配置已发布' : '智能助手草稿已保存');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell
      title="智能助手"
      description="管理助手设置、快捷卡片、联网搜索、Markdown 技能库、运行批次与用户效果反馈。"
    >
      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={(k) => onSubTabChange?.(k)}
        items={[
          {
            key: 'settings',
            label: '助手设置',
            children:
              loading && !config ? (
                <div className="module-loading">
                  <Spin />
                  <span>正在加载智能助手配置…</span>
                </div>
              ) : (
                <Space direction="vertical" size={16} className="module-stack">
                  {error && <Alert type="error" showIcon message={error} />}

                  {config && data && (
                    <Card
                      title="智能助手 · Pi Agent Core"
                      extra={
                        <Space size={8}>
                          <Button
                            aria-label="保存草稿"
                            loading={busy}
                            disabled={busy}
                            onClick={() => void save(false)}
                          >
                            保存草稿
                          </Button>
                          <Button
                            type="primary"
                            aria-label="发布配置"
                            loading={busy}
                            disabled={busy}
                            onClick={() => void save(true)}
                          >
                            发布配置
                          </Button>
                        </Space>
                      }
                    >
                      <Form layout="vertical" component="div">
                        <Form.Item
                          label="启用智能助手"
                          extra="调度所用文本与生图模型自动复用「渠道与模型 → 全平台模型」配置。"
                        >
                          <Switch
                            aria-label="启用智能助手"
                            checked={config.enabled}
                            disabled={busy}
                            onChange={(enabled) => setConfig({ ...config, enabled })}
                          />
                        </Form.Item>

                        <div className="form-grid">
                          <Form.Item label="单次执行最大对话轮次">
                            <InputNumber
                              aria-label="最大对话轮次"
                              min={1}
                              precision={0}
                              style={{ width: '100%' }}
                              value={config.maxTurns}
                              disabled={busy}
                              onChange={(v) =>
                                setConfig({ ...config, maxTurns: typeof v === 'number' ? v : 12 })
                              }
                            />
                          </Form.Item>
                          <Form.Item label="单次执行最大工具调用">
                            <InputNumber
                              aria-label="最大工具调用"
                              min={1}
                              precision={0}
                              style={{ width: '100%' }}
                              value={config.maxTools}
                              disabled={busy}
                              onChange={(v) =>
                                setConfig({ ...config, maxTools: typeof v === 'number' ? v : 20 })
                              }
                            />
                          </Form.Item>
                          <Form.Item label="单次执行最多生图张数">
                            <InputNumber
                              aria-label="最多生图张数"
                              min={0}
                              precision={0}
                              style={{ width: '100%' }}
                              value={config.maxImages}
                              disabled={busy}
                              onChange={(v) =>
                                setConfig({ ...config, maxImages: typeof v === 'number' ? v : 3 })
                              }
                            />
                          </Form.Item>
                          <Form.Item label="单次执行超时时间（分钟）">
                            <InputNumber
                              aria-label="超时时间（分钟）"
                              min={1}
                              precision={0}
                              style={{ width: '100%' }}
                              value={config.maxMinutes}
                              disabled={busy}
                              onChange={(v) =>
                                setConfig({ ...config, maxMinutes: typeof v === 'number' ? v : 15 })
                              }
                            />
                          </Form.Item>
                          <Form.Item label="单轮最多启用技能数（1-10）">
                            <InputNumber
                              aria-label="单轮最多启用技能数"
                              min={1}
                              max={10}
                              precision={0}
                              style={{ width: '100%' }}
                              value={config.maxSkills ?? 2}
                              disabled={busy}
                              onChange={(v) =>
                                setConfig({ ...config, maxSkills: typeof v === 'number' ? v : 2 })
                              }
                            />
                          </Form.Item>
                        </div>

                        <Form.Item label="助手系统提示词">
                          <Input.TextArea
                            aria-label="助手系统提示词"
                            rows={5}
                            value={config.instructions}
                            disabled={busy}
                            onChange={(e) => setConfig({ ...config, instructions: e.target.value })}
                          />
                        </Form.Item>

                        <Form.Item label="开放给助手的业务工具" style={{ marginBottom: 0 }}>
                          <Checkbox.Group
                            value={config.tools}
                            disabled={busy}
                            onChange={(vals) =>
                              setConfig({
                                ...config,
                                tools: vals as AgentConfig['tools'],
                              })
                            }
                            options={agentTools.map((tool) => ({
                              value: tool,
                              label: TOOL_LABELS[tool],
                            }))}
                          />
                        </Form.Item>
                      </Form>
                    </Card>
                  )}

                  {data && data.versions.length > 0 && (
                    <Card size="small" title="最近已发布配置版本">
                      <Space direction="vertical" size={6} className="module-stack">
                        {data.versions.slice(0, 5).map((ver) => (
                          <div key={ver.id} className="settings-note">
                            V{ver.version} · {ver.config.enabled ? '已开启' : '未开启'} ·{' '}
                            {formatBeijingTime(ver.createdAt)}
                            {ver.id === data.currentVersionId ? '（当前生效）' : ''}
                          </div>
                        ))}
                      </Space>
                    </Card>
                  )}
                </Space>
              ),
          },
          {
            key: 'starters',
            label: '快捷卡片',
            children: <AgentStartersTab />,
          },
          {
            key: 'search',
            label: '联网搜索',
            children: <AgentSearchTab />,
          },
          {
            key: 'skills',
            label: '技能管理',
            children: <AgentSkillsTab />,
          },
          {
            key: 'runs',
            label: '任务记录',
            children: <AgentRunsTab />,
          },
          {
            key: 'feedback',
            label: '效果反馈',
            children: <AgentFeedbackTab />,
          },
        ]}
      />
    </PageShell>
  );
}

export default AgentPage;
