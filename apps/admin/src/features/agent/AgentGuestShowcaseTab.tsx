import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
} from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type {
  AdminAgentGuestShowcaseResponse,
  AgentGuestCustomSample,
  AgentGuestShowcaseConfig,
} from '../../../../../packages/contracts/src/guest';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { toast } from '../../shared/toast';

const PRESET_CUSTOM_SAMPLE: AgentGuestCustomSample = {
  title: '周末亲子连住 2 晚套餐 · 营销策划与海报建议',
  userPrompt:
    '帮我策划一份「周末亲子连住 2 晚套餐」朋友圈与企微推文方案，并给出家庭房宣传海报建议。',
  planSummary: '结合酒店亲子卖点，交付推广文案并提出配图建议卡',
  steps: [
    '读取酒店档案与亲子客群偏好',
    '拆解周末亲子连住核心卖点与价格锚点',
    '生成朋友圈/企微双版本推广文案',
    '整理家庭房海报配图建议（AgentActionProposal）',
  ],
  assistantReply:
    '### 推广方案核心亮点\n\n- **主推权益**：周五/周六连住 2 晚亲子家庭房 + 双人自助早餐 + 1 次儿童手作体验。\n- **朋友圈短文案**：不用赶早班机，把周末留给自然与慢生活。预订亲子连住 2 晚套餐，含双早与儿童手作活动，私信管家锁房。\n- **企微社群追单话术**：适合本周五入住的家庭客群，前 10 组加赠延迟退房至 14:00。',
  proposalTitle: '周末亲子家庭房竖版宣传海报',
  proposalDescription:
    '温暖自然光线下的亲子主题客房场景，画面留白放置“周末连住 2 晚含双早”标题，适合 3:4 竖版朋友圈配图。',
};

export function AgentGuestShowcaseTab() {
  const [data, setData] = useState<AdminAgentGuestShowcaseResponse>();
  const [config, setConfig] = useState<AgentGuestShowcaseConfig>();
  const [stepsText, setStepsText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);

  function applyResponse(res: AdminAgentGuestShowcaseResponse) {
    setData(res);
    setConfig(res.config);
    setStepsText((res.config.customSample?.steps ?? PRESET_CUSTOM_SAMPLE.steps).join('\n'));
  }

  async function load() {
    setLoading(true);
    setError('');
    setConflict(false);
    try {
      applyResponse(await api<AdminAgentGuestShowcaseResponse>('/admin/agent/guest-showcase'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function updateCustom(patch: Partial<AgentGuestCustomSample>) {
    if (!config) return;
    const base = config.customSample ?? PRESET_CUSTOM_SAMPLE;
    setConfig({
      ...config,
      customSample: { ...base, ...patch },
    });
  }

  async function save() {
    if (!data || !config) return;
    setSaving(true);
    setError('');
    setConflict(false);
    const parsedSteps = stepsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 8);
    const nextConfig: AgentGuestShowcaseConfig = {
      ...config,
      taskId: config.mode === 'task' ? config.taskId : null,
      customSample:
        config.mode === 'custom'
          ? {
              ...(config.customSample ?? PRESET_CUSTOM_SAMPLE),
              steps: parsedSteps.length ? parsedSteps : PRESET_CUSTOM_SAMPLE.steps,
            }
          : config.customSample,
    };
    try {
      const res = await api<AdminAgentGuestShowcaseResponse>(
        '/admin/agent/guest-showcase',
        'PATCH',
        { revision: data.revision, config: nextConfig },
      );
      applyResponse(res);
      toast.success('游客示例配置已保存');
    } catch (e) {
      setError(messageOf(e));
      setConflict(e instanceof ApiError && e.status === 409);
    } finally {
      setSaving(false);
    }
  }

  if (loading && !config) {
    return (
      <div className="module-loading">
        <Spin />
        <span>正在加载游客示例配置…</span>
      </div>
    );
  }

  if (!config) {
    return (
      <Alert
        type="error"
        showIcon
        message={error || '无法加载游客示例配置'}
        action={<Button onClick={() => void load()}>重试</Button>}
      />
    );
  }

  const custom = config.customSample ?? PRESET_CUSTOM_SAMPLE;

  return (
    <Space direction="vertical" size={16} className="module-stack">
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            conflict ? (
              <Button size="small" onClick={() => void load()}>
                刷新配置
              </Button>
            ) : undefined
          }
        />
      )}

      <Card>
        <div className="social-provider-title">
          <div>
            <Space size={10} wrap>
              <strong>管理员配置游客示例任务</strong>
              <StatusBadge tone={config.enabled ? 'success' : 'neutral'}>
                {config.enabled ? '已启用自定义/任务示例' : '使用前端内置精选酒店案例'}
              </StatusBadge>
            </Space>
            <div className="settings-note" style={{ marginTop: 4 }}>
              关闭时，游客进入「智能助手」默认展示系统内置的精选酒店示范案例；开启后可指定管理员历史任务或自定义示例文案。
            </div>
          </div>
          <Space size={8}>
            <span>启用配置示例</span>
            <Switch
              aria-label="启用配置示例"
              checked={config.enabled}
              disabled={saving}
              onChange={(checked) =>
                setConfig({
                  ...config,
                  enabled: checked,
                  mode: checked && config.mode === 'builtin' ? 'custom' : config.mode,
                  customSample: config.customSample ?? PRESET_CUSTOM_SAMPLE,
                })
              }
            />
          </Space>
        </div>
      </Card>

      {config.enabled && (
        <Card title="示例来源与内容">
          <Form layout="vertical" component="div">
            <Form.Item label="示例来源">
              <Radio.Group
                value={config.mode}
                disabled={saving}
                onChange={(e) => {
                  const mode = e.target.value as AgentGuestShowcaseConfig['mode'];
                  setConfig({
                    ...config,
                    mode,
                    customSample: config.customSample ?? PRESET_CUSTOM_SAMPLE,
                  });
                }}
              >
                <Space direction="vertical">
                  <Radio value="custom">自定义示例内容（推荐，完全可控）</Radio>
                  <Radio value="task">指定当前管理员名下已完成任务（自动脱敏私有资料）</Radio>
                  <Radio value="builtin">回退使用前端内置精选酒店案例</Radio>
                </Space>
              </Radio.Group>
            </Form.Item>

            {config.mode === 'task' && (
              <Form.Item
                label="选择管理员已完成任务"
                extra="出于数据隔离原则，仅列出当前登录管理员自己创建的已完成任务；公开展示时会自动剥离酒店档案、个人素材与底层请求日志。"
              >
                <Select
                  aria-label="选择管理员已完成任务"
                  placeholder="请选择一条已完成任务"
                  value={config.taskId ?? undefined}
                  disabled={saving}
                  options={(data?.taskOptions ?? []).map((t) => ({
                    value: t.id,
                    label: `${t.title}（${t.messageCount} 条消息 · ${t.status}）`,
                  }))}
                  onChange={(taskId) => setConfig({ ...config, taskId })}
                />
              </Form.Item>
            )}

            {config.mode === 'custom' && (
              <Space direction="vertical" size={12} className="module-stack">
                <div>
                  <Button
                    size="small"
                    disabled={saving}
                    onClick={() => {
                      setConfig({ ...config, customSample: PRESET_CUSTOM_SAMPLE });
                      setStepsText(PRESET_CUSTOM_SAMPLE.steps.join('\n'));
                    }}
                  >
                    填入酒店示范模板
                  </Button>
                </div>
                <Form.Item label="示例标题" required>
                  <Input
                    aria-label="示例标题"
                    maxLength={120}
                    value={custom.title}
                    disabled={saving}
                    onChange={(e) => updateCustom({ title: e.target.value })}
                  />
                </Form.Item>
                <Form.Item label="示例用户提问" required>
                  <Input.TextArea
                    aria-label="示例用户提问"
                    rows={2}
                    maxLength={1500}
                    value={custom.userPrompt}
                    disabled={saving}
                    onChange={(e) => updateCustom({ userPrompt: e.target.value })}
                  />
                </Form.Item>
                <Form.Item label="任务计划目标" required>
                  <Input
                    aria-label="任务计划目标"
                    maxLength={300}
                    value={custom.planSummary}
                    disabled={saving}
                    onChange={(e) => updateCustom({ planSummary: e.target.value })}
                  />
                </Form.Item>
                <Form.Item label="执行步骤（每行 1 条，最多 8 条）" required>
                  <Input.TextArea
                    aria-label="执行步骤"
                    rows={4}
                    value={stepsText}
                    disabled={saving}
                    onChange={(e) => setStepsText(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="助手示范回复（支持 Markdown）" required>
                  <Input.TextArea
                    aria-label="助手示范回复"
                    rows={5}
                    maxLength={4000}
                    value={custom.assistantReply}
                    disabled={saving}
                    onChange={(e) => updateCustom({ assistantReply: e.target.value })}
                  />
                </Form.Item>
                <div className="form-grid">
                  <Form.Item label="配图建议卡标题（可选）">
                    <Input
                      aria-label="配图建议卡标题"
                      maxLength={120}
                      value={custom.proposalTitle}
                      disabled={saving}
                      onChange={(e) => updateCustom({ proposalTitle: e.target.value })}
                    />
                  </Form.Item>
                  <Form.Item label="配图建议卡说明（可选）">
                    <Input
                      aria-label="配图建议卡说明"
                      maxLength={600}
                      value={custom.proposalDescription}
                      disabled={saving}
                      onChange={(e) => updateCustom({ proposalDescription: e.target.value })}
                    />
                  </Form.Item>
                </div>
              </Space>
            )}
          </Form>
        </Card>
      )}

      <div>
        <Button type="primary" loading={saving} onClick={() => void save()}>
          保存游客示例配置
        </Button>
      </div>
    </Space>
  );
}
