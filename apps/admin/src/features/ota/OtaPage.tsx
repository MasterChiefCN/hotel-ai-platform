import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Collapse,
  Form,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
} from 'antd';
import { api, getCsrfToken, messageOf } from '../../../../../packages/client/src';
import type { PlatformModelView } from '../../../../../packages/contracts/src/channels';
import {
  otaPlatforms,
  otaScenes,
  type AdminOtaTemplate,
  type OtaConfig,
  type OtaRuleConfig,
  type OtaRuleExample,
  type OtaRuleView,
} from '../../../../../packages/contracts/src/ota';
import { CopyableId } from '../../design-system/components/CopyableId';
import { MediaDropzone } from '../../design-system/components/MediaDropzone';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';
import { AnnouncementsPage, type AnnouncementDraft } from '../announcements/AnnouncementsPage';

interface OtaRunItem {
  id: string;
  userId: string;
  scene: string;
  status: string;
  charged: string;
  errorCode: string | null;
  createdAt: string;
}

interface OtaRunPage {
  page: number;
  total: number;
  items: OtaRunItem[];
}

export type OtaSubTab = 'information' | 'rules' | 'templates' | 'layouts' | 'runs';

export function OtaPage({
  subTab,
  onSubTabChange,
}: {
  subTab?: string;
  onSubTabChange?: (sub: string) => void;
}) {
  const activeTab: OtaSubTab =
    subTab === 'rules' || subTab === 'templates' || subTab === 'layouts' || subTab === 'runs'
      ? subTab
      : 'information';

  const [rules, setRules] = useState<OtaRuleView[]>([]);
  const [templates, setTemplates] = useState<AdminOtaTemplate[]>([]);
  const [models, setModels] = useState<PlatformModelView[]>([]);
  const [runKind, setRunKind] = useState<'AI' | 'RENDER'>('AI');
  const [runPage, setRunPage] = useState(1);
  const [runs, setRuns] = useState<OtaRunPage>({ page: 1, total: 0, items: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [infoDraft, setInfoDraft] = useState<AnnouncementDraft>();

  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<OtaRuleView | null>(null);
  const [ruleKey, setRuleKey] = useState('');
  const [rulePlatform, setRulePlatform] = useState<keyof typeof otaPlatforms>('ctrip');
  const [ruleKind, setRuleKind] = useState<'APPEAL' | 'INCIDENT'>('APPEAL');
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleSourceUrl, setRuleSourceUrl] = useState('');
  const [rulePublishedDate, setRulePublishedDate] = useState('');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState('');
  const [ruleEffectiveUntil, setRuleEffectiveUntil] = useState('');
  const [ruleContent, setRuleContent] = useState('');
  const [ruleAssetIds, setRuleAssetIds] = useState<string[]>([]);
  const [ruleAssetUrls, setRuleAssetUrls] = useState<Record<string, string>>({});
  const [ruleCategoriesText, setRuleCategoriesText] = useState('');
  const [ruleExamples, setRuleExamples] = useState<OtaRuleExample[]>([]);
  const [ruleError, setRuleError] = useState('');

  const [tplDrawerOpen, setTplDrawerOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<AdminOtaTemplate | null>(null);
  const [tplConfig, setTplConfig] = useState<OtaConfig | null>(null);
  const [tplError, setTplError] = useState('');

  const loadRulesAndTemplates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [r, t, m] = await Promise.all([
        api<OtaRuleView[]>('/admin/ota/rules'),
        api<AdminOtaTemplate[]>('/admin/ota/templates'),
        api<PlatformModelView[]>('/admin/models'),
      ]);
      setRules(r);
      setTemplates(t);
      setModels(m);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRuns = useCallback(async () => {
    try {
      setRuns(await api<OtaRunPage>(`/admin/ota/runs?kind=${runKind}&page=${runPage}`));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [runKind, runPage]);

  useEffect(() => {
    void loadRulesAndTemplates();
  }, [loadRulesAndTemplates]);

  useEffect(() => {
    if (activeTab === 'runs') void loadRuns();
  }, [activeTab, loadRuns]);

  function openCreateRule() {
    setEditingRule(null);
    setRuleKey('');
    setRulePlatform('ctrip');
    setRuleKind('APPEAL');
    setRuleTitle('');
    setRuleSourceUrl('');
    setRulePublishedDate('');
    setRuleEffectiveFrom('');
    setRuleEffectiveUntil('');
    setRuleContent('');
    setRuleAssetIds([]);
    setRuleAssetUrls({});
    setRuleCategoriesText('');
    setRuleExamples([]);
    setRuleError('');
    setRuleDrawerOpen(true);
  }

  async function openEditRule(rule: OtaRuleView) {
    const cfg = rule.draft ?? rule.published;
    setEditingRule(rule);
    setRuleKey('');
    setRulePlatform(rule.platform);
    setRuleKind(rule.kind === 'INCIDENT' ? 'INCIDENT' : 'APPEAL');
    setRuleTitle(cfg?.title ?? '');
    setRuleSourceUrl(cfg?.sourceUrl ?? '');
    setRulePublishedDate(cfg?.publishedDate ?? '');
    setRuleEffectiveFrom(cfg?.effectiveFrom ?? '');
    setRuleEffectiveUntil(cfg?.effectiveUntil ?? '');
    setRuleContent(cfg?.content ?? '');
    const ids = cfg?.assetIds ?? [];
    setRuleAssetIds(ids);
    setRuleCategoriesText((cfg?.categories ?? []).join('\n'));
    setRuleExamples(cfg?.examples ?? []);
    setRuleError('');
    setRuleDrawerOpen(true);

    if (ids.length > 0) {
      const entries = await Promise.all(
        ids.map(async (id: string) => {
          try {
            const res = await api<{ url: string }>(`/admin/ota/rule-assets/${id}`);
            return [id, res.url] as const;
          } catch {
            return [id, ''] as const;
          }
        }),
      );
      setRuleAssetUrls(Object.fromEntries(entries.filter(([, url]) => Boolean(url))));
    } else {
      setRuleAssetUrls({});
    }
  }

  async function uploadRuleAsset(file: File) {
    setBusy(true);
    setRuleError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/v1/admin/ota/rule-assets', {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-csrf-token': await getCsrfToken() },
        body: fd,
      });
      const data = (await res.json()) as { id?: string; message?: string };
      if (!res.ok || !data.id) throw new Error(data.message ?? '规则截图上传失败');
      setRuleAssetIds((prev) => [...prev, data.id!].slice(0, 3));
      const urlRes = await api<{ url: string }>(`/admin/ota/rule-assets/${data.id}`);
      setRuleAssetUrls((prev) => ({ ...prev, [data.id!]: urlRes.url }));
      toast.success('规则原文截图已上传');
    } catch (e) {
      setRuleError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function buildRuleConfig(): OtaRuleConfig {
    const categories = ruleCategoriesText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      title: ruleTitle.trim(),
      sourceUrl: ruleSourceUrl.trim(),
      publishedDate: rulePublishedDate.trim() || null,
      effectiveFrom: ruleEffectiveFrom.trim() || null,
      effectiveUntil: ruleEffectiveUntil.trim() || null,
      content: ruleContent.trim(),
      assetIds: ruleAssetIds,
      categories,
      examples: ruleExamples.filter((ex) => ex.id.trim() && ex.input.trim()),
    };
  }

  async function saveRuleDraft() {
    setBusy(true);
    setRuleError('');
    try {
      const prevIds = new Set(rules.map((r) => r.id));
      const config = buildRuleConfig();
      const rows = editingRule
        ? await api<OtaRuleView[]>(`/admin/ota/rules/${editingRule.id}/versions`, 'POST', {
            revision: editingRule.revision,
            config,
          })
        : await api<OtaRuleView[]>('/admin/ota/rules', 'POST', {
            revision: 0,
            key: ruleKey.trim(),
            platform: rulePlatform,
            kind: ruleKind,
            config,
          });
      setRules(rows);
      const updated = editingRule
        ? rows.find((r) => r.id === editingRule.id)
        : rows.find((r) => !prevIds.has(r.id));
      if (updated) setEditingRule(updated);
      toast.success('OTA 规则草稿已保存');
    } catch (e) {
      setRuleError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function publishRule(rule: OtaRuleView) {
    setBusy(true);
    setRuleError('');
    try {
      const rows = await api<OtaRuleView[]>(`/admin/ota/rules/${rule.id}/publish`, 'POST', {
        revision: rule.revision,
      });
      setRules(rows);
      const updated = rows.find((r) => r.id === rule.id);
      if (editingRule?.id === rule.id && updated) setEditingRule(updated);
      toast.success('规则已完成审核并发布生效');
    } catch (e) {
      if (ruleDrawerOpen) setRuleError(messageOf(e));
      else toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function withdrawRule(rule: OtaRuleView) {
    setBusy(true);
    try {
      setRules(
        await api<OtaRuleView[]>(`/admin/ota/rules/${rule.id}/withdraw`, 'POST', {
          revision: rule.revision,
        }),
      );
      toast.success('已撤回规则展示');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(rule: OtaRuleView) {
    setBusy(true);
    try {
      setRules(
        await api<OtaRuleView[]>(`/admin/ota/rules/${rule.id}`, 'DELETE', {
          revision: rule.revision,
        }),
      );
      toast.success('已删除 OTA 规则');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function convertNewsToAnnouncement(rule: OtaRuleView) {
    const cfg = rule.draft ?? rule.published;
    if (!cfg) return;
    setInfoDraft({
      title: cfg.title,
      content: cfg.content,
      platform: rule.platform,
      sourceUrl: cfg.sourceUrl || undefined,
    });
    onSubTabChange?.('information');
  }

  function openEditTemplate(t: AdminOtaTemplate) {
    const latest = t.draft ?? t.versions[0]?.config;
    setEditingTpl(t);
    setTplConfig(
      latest
        ? { ...latest }
        : {
            name: otaScenes.find((s) => s.id === t.scene)?.name ?? t.scene,
            description: '',
            prompt: '',
            defaultModelId: null,
            styles: ['business', 'couple', 'fashion'],
          },
    );
    setTplError('');
    setTplDrawerOpen(true);
  }

  async function saveTemplateDraft() {
    if (!editingTpl || !tplConfig) return;
    setBusy(true);
    setTplError('');
    try {
      const next = await api<AdminOtaTemplate[]>(
        `/admin/ota/templates/${editingTpl.id}/versions`,
        'POST',
        { revision: editingTpl.revision, config: tplConfig },
      );
      setTemplates(next);
      const updated = next.find((item) => item.id === editingTpl.id);
      if (updated) setEditingTpl(updated);
      toast.success('OTA 模板草稿已保存');
    } catch (e) {
      setTplError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function publishTemplate(t: AdminOtaTemplate) {
    setBusy(true);
    try {
      const next = await api<AdminOtaTemplate[]>(`/admin/ota/templates/${t.id}/publish`, 'POST', {
        revision: t.revision,
      });
      setTemplates(next);
      const updated = next.find((item) => item.id === t.id);
      if (editingTpl?.id === t.id && updated) setEditingTpl(updated);
      toast.success('OTA 业务模板已发布');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleTemplateEnabled(t: AdminOtaTemplate, enabled: boolean) {
    setBusy(true);
    try {
      setTemplates(
        await api<AdminOtaTemplate[]>(`/admin/ota/templates/${t.id}`, 'PATCH', {
          revision: t.revision,
          enabled,
        }),
      );
      toast.success(enabled ? '已启用该 OTA 业务模板' : '已停用该 OTA 业务模板');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const textModels = models.filter((m) => m.kind === 'text');

  return (
    <PageShell
      title="OTA 运营"
      description="维护 OTA 平台信息公告、AI 差评与异常报备参考规则、提示词模板及长图渲染运行记录。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={(k) => onSubTabChange?.(k)}
        items={[
          {
            key: 'information',
            label: 'OTA平台信息',
            children: (
              <AnnouncementsPage
                channel="OTA"
                initialDraft={infoDraft}
                onDraftConsumed={() => setInfoDraft(undefined)}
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
                    icon={<Icon name="plus" size={14} />}
                    onClick={openCreateRule}
                  >
                    新增规则
                  </Button>
                }
              >
                <p className="settings-note" style={{ marginBottom: 14 }}>
                  规则仅作 AI
                  申诉建议与报备整理参照；发布前必须核验来源链接或规则截图，并填写发布与生效日期。
                </p>
                <Table<OtaRuleView>
                  rowKey="id"
                  loading={loading}
                  dataSource={rules}
                  pagination={false}
                  columns={[
                    {
                      title: '规则标识与标题',
                      key: 'title',
                      render: (_, r) => {
                        const cfg = r.draft ?? r.published;
                        return (
                          <div>
                            <strong>{cfg?.title ?? r.id}</strong>
                            <div className="settings-note">
                              <CopyableId value={r.id} /> · 管理员添加
                            </div>
                          </div>
                        );
                      },
                    },
                    {
                      title: '平台 / 类型',
                      key: 'platform',
                      width: 150,
                      render: (_, r) =>
                        `${otaPlatforms[r.platform]} · ${
                          r.kind === 'INCIDENT'
                            ? '异常报备'
                            : r.kind === 'NEWS'
                              ? '旧资讯'
                              : '差评申诉'
                        }`,
                    },
                    {
                      title: '状态',
                      key: 'status',
                      width: 150,
                      render: (_, r) => (
                        <Space size={4} wrap>
                          <StatusBadge tone={r.enabled ? 'success' : 'neutral'}>
                            {r.enabled ? '已发布' : r.currentVersionId ? '已撤回' : '草稿'}
                          </StatusBadge>
                          {r.draft && <StatusBadge tone="warning">有草稿</StatusBadge>}
                        </Space>
                      ),
                    },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 280,
                      render: (_, r) => (
                        <Space size={6} wrap>
                          {r.kind === 'NEWS' ? (
                            <Button size="small" onClick={() => convertNewsToAnnouncement(r)}>
                              整理为OTA平台信息
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => void openEditRule(r)}
                            >
                              编辑
                            </Button>
                          )}
                          {r.kind !== 'NEWS' && r.draft && (
                            <Button
                              size="small"
                              type="primary"
                              disabled={busy}
                              onClick={() => void publishRule(r)}
                            >
                              发布已审核规则
                            </Button>
                          )}
                          {r.enabled && (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => void withdrawRule(r)}
                            >
                              撤回
                            </Button>
                          )}
                          <Button
                            size="small"
                            danger
                            disabled={busy}
                            onClick={() => void deleteRule(r)}
                          >
                            删除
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
            key: 'templates',
            label: '提示词模板',
            children: (
              <Card title="工具配置与不可变发布版本">
                <Table<AdminOtaTemplate>
                  rowKey="id"
                  loading={loading}
                  dataSource={templates}
                  pagination={false}
                  columns={[
                    {
                      title: '业务场景',
                      key: 'scene',
                      render: (_, t) => otaScenes.find((s) => s.id === t.scene)?.name ?? t.scene,
                    },
                    {
                      title: '当前版本',
                      key: 'version',
                      width: 120,
                      render: (_, t) => (t.versions[0] ? `V${t.versions[0].version}` : '未发布'),
                    },
                    {
                      title: '启用',
                      key: 'enabled',
                      width: 100,
                      render: (_, t) => (
                        <Switch
                          aria-label={`启用 OTA 模板 ${t.scene}`}
                          checked={t.enabled}
                          disabled={busy}
                          onChange={(checked) => void toggleTemplateEnabled(t, checked)}
                        />
                      ),
                    },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 220,
                      render: (_, t) => (
                        <Space size={8}>
                          <Button size="small" disabled={busy} onClick={() => openEditTemplate(t)}>
                            编辑
                          </Button>
                          {t.draft && (
                            <Button
                              size="small"
                              type="primary"
                              disabled={busy}
                              onClick={() => void publishTemplate(t)}
                            >
                              发布草稿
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
            key: 'layouts',
            label: '排版规格',
            children: (
              <Card title="三套初始版式">
                <p className="settings-note" style={{ marginBottom: 14 }}>
                  详情页免费长图采用固定 1000px 宽度模板与独立渲染 Worker，支持 22 张图预算（最多 30
                  张参考输入受所选模型限制），渲染不扣 AI 生图积分。
                </p>
                <div className="plan-grid">
                  <div className="panel-surface">
                    <strong>商务简洁（business）</strong>
                    <p className="settings-note">
                      米金与深海蓝搭配，突出交通便利、会议宴会与差旅效率。
                    </p>
                  </div>
                  <div className="panel-surface">
                    <strong>情侣温情（couple）</strong>
                    <p className="settings-note">
                      柔粉与暖陶色调，突出双人房景、氛围体验与约会卖点。
                    </p>
                  </div>
                  <div className="panel-surface">
                    <strong>时尚潮流（fashion）</strong>
                    <p className="settings-note">
                      炭黑与赤陶对比，突出设计感空间、特色餐饮与网红打卡点。
                    </p>
                  </div>
                </div>
              </Card>
            ),
          },
          {
            key: 'runs',
            label: '运行记录',
            children: (
              <Card
                title="脱敏运行元数据"
                extra={
                  <Space size={8}>
                    <Select
                      aria-label="记录类型"
                      value={runKind}
                      style={{ width: 150 }}
                      options={[
                        { value: 'AI', label: 'AI 分析记录' },
                        { value: 'RENDER', label: '长图排版记录' },
                      ]}
                      onChange={(k) => {
                        setRunKind(k);
                        setRunPage(1);
                      }}
                    />
                    <Button
                      icon={<Icon name="refresh" size={14} />}
                      onClick={() => void loadRuns()}
                    >
                      刷新
                    </Button>
                  </Space>
                }
              >
                <Table<OtaRunItem>
                  rowKey="id"
                  dataSource={runs.items}
                  pagination={{
                    current: runPage,
                    total: runs.total,
                    pageSize: 20,
                    onChange: setRunPage,
                  }}
                  columns={[
                    { title: '记录 ID', key: 'id', render: (_, r) => <CopyableId value={r.id} /> },
                    {
                      title: '场景',
                      dataIndex: 'scene',
                      key: 'scene',
                      render: (s: string) => otaScenes.find((item) => item.id === s)?.name ?? s,
                    },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      key: 'status',
                      render: (s: string) => (
                        <StatusBadge
                          tone={
                            s === 'SUCCEEDED' ? 'success' : s === 'FAILED' ? 'error' : 'warning'
                          }
                        >
                          {s}
                        </StatusBadge>
                      ),
                    },
                    { title: '消耗积分', dataIndex: 'charged', key: 'charged' },
                    {
                      title: '错误码',
                      dataIndex: 'errorCode',
                      key: 'errorCode',
                      render: (v) => v ?? '—',
                    },
                    {
                      title: '时间',
                      dataIndex: 'createdAt',
                      key: 'createdAt',
                      render: (v: string) => formatBeijingTime(v),
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      <WorkDrawer
        open={ruleDrawerOpen}
        title={editingRule ? '编辑规则' : '新增规则'}
        width={880}
        busy={busy}
        onClose={() => setRuleDrawerOpen(false)}
        footer={
          <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
            <Button disabled={busy} onClick={() => setRuleDrawerOpen(false)}>
              关闭
            </Button>
            <Space size={8}>
              <Button
                aria-label="保存草稿"
                aria-busy={busy}
                loading={busy}
                disabled={busy}
                onClick={() => void saveRuleDraft()}
              >
                保存草稿
              </Button>
              {editingRule?.draft && (
                <Button
                  type="primary"
                  loading={busy}
                  disabled={busy}
                  onClick={() => void publishRule(editingRule)}
                >
                  发布已审核规则
                </Button>
              )}
            </Space>
          </Space>
        }
      >
        {ruleError && (
          <Alert type="error" showIcon message={ruleError} style={{ marginBottom: 12 }} />
        )}

        <Form layout="vertical" component="div">
          <div className="form-grid">
            {!editingRule && (
              <Form.Item
                label="规则标识"
                required
                extra="创建后不可更改，仅允许小写字母、数字和短横线"
              >
                <Input
                  aria-label="规则标识"
                  placeholder="如 ctrip-appeal-rules-2026"
                  value={ruleKey}
                  disabled={busy}
                  onChange={(e) => setRuleKey(e.target.value)}
                />
              </Form.Item>
            )}
            <Form.Item label="规则标题" required>
              <Input
                aria-label="规则标题"
                maxLength={100}
                value={ruleTitle}
                disabled={busy}
                onChange={(e) => setRuleTitle(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="所属平台" htmlFor="ota-rule-platform" required>
              <Select
                id="ota-rule-platform"
                value={rulePlatform}
                disabled={busy || Boolean(editingRule)}
                options={(Object.keys(otaPlatforms) as (keyof typeof otaPlatforms)[]).map((k) => ({
                  value: k,
                  label: otaPlatforms[k],
                }))}
                onChange={setRulePlatform}
              />
            </Form.Item>
            <Form.Item label="规则类型" htmlFor="ota-rule-kind" required>
              <Select
                id="ota-rule-kind"
                value={ruleKind}
                disabled={busy || Boolean(editingRule)}
                options={[
                  { value: 'APPEAL', label: '差评申诉指引' },
                  { value: 'INCIDENT', label: '异常行为报备分类' },
                ]}
                onChange={setRuleKind}
              />
            </Form.Item>
          </div>

          <Form.Item label="来源链接（或上传原文截图）">
            <Input
              aria-label="来源链接（或上传原文截图）"
              placeholder="https://…（发布前须提供 HTTPS 链接或上传规则截图）"
              value={ruleSourceUrl}
              disabled={busy}
              onChange={(e) => setRuleSourceUrl(e.target.value)}
            />
          </Form.Item>

          <div className="form-grid">
            <Form.Item label="发布日期">
              <Input
                type="date"
                aria-label="发布日期"
                value={rulePublishedDate}
                disabled={busy}
                onChange={(e) => setRulePublishedDate(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="生效日期">
              <Input
                type="date"
                aria-label="生效日期"
                value={ruleEffectiveFrom}
                disabled={busy}
                onChange={(e) => setRuleEffectiveFrom(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="失效日期（可选）">
              <Input
                type="date"
                aria-label="失效日期"
                value={ruleEffectiveUntil}
                disabled={busy}
                onChange={(e) => setRuleEffectiveUntil(e.target.value)}
              />
            </Form.Item>
          </div>

          <Form.Item label="规则截图附件（最多 3 张）">
            <Space direction="vertical" size={8} className="module-stack">
              <MediaDropzone
                ariaLabel="上传规则截图"
                title="点击或拖拽上传规则官方截图"
                disabled={busy || ruleAssetIds.length >= 3}
                onFile={(file) => void uploadRuleAsset(file)}
              />
              {ruleAssetIds.length > 0 && (
                <Space wrap size={8}>
                  {ruleAssetIds.map((assetId) => (
                    <Tag
                      key={assetId}
                      closable
                      onClose={() =>
                        setRuleAssetIds((prev) => prev.filter((item) => item !== assetId))
                      }
                    >
                      {ruleAssetUrls[assetId] ? (
                        <a href={ruleAssetUrls[assetId]} target="_blank" rel="noreferrer">
                          截图 {assetId.slice(0, 8)}
                        </a>
                      ) : (
                        `截图 ${assetId.slice(0, 8)}`
                      )}
                    </Tag>
                  ))}
                </Space>
              )}
            </Space>
          </Form.Item>

          {ruleKind === 'INCIDENT' && (
            <Form.Item label="平台报备分类清单（每行或英文逗号分隔，发布报备规则必填）">
              <Input.TextArea
                aria-label="报备分类"
                rows={2}
                value={ruleCategoriesText}
                disabled={busy}
                onChange={(e) => setRuleCategoriesText(e.target.value)}
              />
            </Form.Item>
          )}

          <Form.Item label="规则原文与分类条件" required>
            <Input.TextArea
              aria-label="规则原文与分类条件"
              rows={5}
              maxLength={6000}
              value={ruleContent}
              disabled={busy}
              onChange={(e) => setRuleContent(e.target.value)}
            />
          </Form.Item>

          <Collapse
            size="small"
            items={[
              {
                key: 'examples',
                label: '场景参考案例（仅辅助分析，不是本次事件事实）',
                children: (
                  <Space direction="vertical" size={10} className="module-stack">
                    <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                      <span className="settings-note">共 {ruleExamples.length} / 50 条</span>
                      <Button
                        size="small"
                        disabled={busy || ruleExamples.length >= 50}
                        onClick={() =>
                          setRuleExamples((prev) => [
                            ...prev,
                            { id: `EX-${prev.length + 1}`, input: '', category: '', guidance: '' },
                          ])
                        }
                      >
                        添加参考案例
                      </Button>
                    </Space>
                    {ruleExamples.map((ex, idx) => (
                      <Card key={idx} size="small" title={`案例 ${idx + 1} · ${ex.id || '未命名'}`}>
                        <Space direction="vertical" size={8} className="module-stack">
                          <div className="form-grid">
                            <Form.Item label="案例编号" style={{ marginBottom: 4 }}>
                              <Input
                                aria-label="案例编号"
                                placeholder="EX-1"
                                value={ex.id}
                                disabled={busy}
                                onChange={(e) =>
                                  setRuleExamples((prev) =>
                                    prev.map((it, i) =>
                                      i === idx ? { ...it, id: e.target.value } : it,
                                    ),
                                  )
                                }
                              />
                            </Form.Item>
                            <Form.Item label="适用分类" style={{ marginBottom: 4 }}>
                              <Input
                                aria-label="适用分类"
                                value={ex.category}
                                disabled={busy}
                                onChange={(e) =>
                                  setRuleExamples((prev) =>
                                    prev.map((it, i) =>
                                      i === idx ? { ...it, category: e.target.value } : it,
                                    ),
                                  )
                                }
                              />
                            </Form.Item>
                          </div>
                          <Form.Item label="场景描述" style={{ marginBottom: 4 }}>
                            <Input.TextArea
                              aria-label="场景描述"
                              rows={2}
                              value={ex.input}
                              disabled={busy}
                              onChange={(e) =>
                                setRuleExamples((prev) =>
                                  prev.map((it, i) =>
                                    i === idx ? { ...it, input: e.target.value } : it,
                                  ),
                                )
                              }
                            />
                          </Form.Item>
                          <Form.Item label="分析要点与待准备材料" style={{ marginBottom: 4 }}>
                            <Input.TextArea
                              aria-label="分析要点与待准备材料"
                              rows={2}
                              value={ex.guidance}
                              disabled={busy}
                              onChange={(e) =>
                                setRuleExamples((prev) =>
                                  prev.map((it, i) =>
                                    i === idx ? { ...it, guidance: e.target.value } : it,
                                  ),
                                )
                              }
                            />
                          </Form.Item>
                          <Button
                            size="small"
                            danger
                            onClick={() =>
                              setRuleExamples((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            删除案例
                          </Button>
                        </Space>
                      </Card>
                    ))}
                  </Space>
                ),
              },
            ]}
          />
        </Form>
      </WorkDrawer>

      <WorkDrawer
        open={tplDrawerOpen}
        title="编辑OTA业务模板"
        width={780}
        busy={busy}
        onClose={() => setTplDrawerOpen(false)}
        footer={
          editingTpl && (
            <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
              <Button disabled={busy} onClick={() => setTplDrawerOpen(false)}>
                关闭
              </Button>
              <Space size={8}>
                <Button loading={busy} disabled={busy} onClick={() => void saveTemplateDraft()}>
                  保存草稿
                </Button>
                {editingTpl.draft && (
                  <Button
                    type="primary"
                    loading={busy}
                    disabled={busy}
                    onClick={() => void publishTemplate(editingTpl)}
                  >
                    发布已保存草稿
                  </Button>
                )}
              </Space>
            </Space>
          )
        }
      >
        {tplError && (
          <Alert type="error" showIcon message={tplError} style={{ marginBottom: 12 }} />
        )}
        {editingTpl && tplConfig && (
          <Form layout="vertical" component="div">
            <Form.Item label="模板名称" required>
              <Input
                value={tplConfig.name}
                maxLength={40}
                disabled={busy}
                onChange={(e) => setTplConfig({ ...tplConfig, name: e.target.value })}
              />
            </Form.Item>
            <Form.Item label="功能描述">
              <Input
                value={tplConfig.description}
                maxLength={200}
                disabled={busy}
                onChange={(e) => setTplConfig({ ...tplConfig, description: e.target.value })}
              />
            </Form.Item>
            <Form.Item label="默认绑定文本模型（留空跟随全平台）" htmlFor="ota-tpl-model">
              <Select
                id="ota-tpl-model"
                allowClear
                placeholder="跟随全平台默认文本模型"
                value={tplConfig.defaultModelId ?? undefined}
                disabled={busy}
                options={textModels.map((m) => ({ value: m.id, label: m.name }))}
                onChange={(v) => setTplConfig({ ...tplConfig, defaultModelId: v ?? null })}
              />
            </Form.Item>
            {editingTpl.scene === 'listing' && (
              <Form.Item label="开放长图风格">
                <Checkbox.Group
                  value={tplConfig.styles}
                  disabled={busy}
                  options={[
                    { value: 'business', label: '商务简洁' },
                    { value: 'couple', label: '情侣温情' },
                    { value: 'fashion', label: '时尚潮流' },
                  ]}
                  onChange={(vals) =>
                    setTplConfig({
                      ...tplConfig,
                      styles: vals as ('business' | 'couple' | 'fashion')[],
                    })
                  }
                />
              </Form.Item>
            )}
            <Form.Item label="模板提示词" required style={{ marginBottom: 0 }}>
              <Input.TextArea
                rows={8}
                value={tplConfig.prompt}
                disabled={busy}
                onChange={(e) => setTplConfig({ ...tplConfig, prompt: e.target.value })}
              />
            </Form.Item>
          </Form>
        )}
      </WorkDrawer>
    </PageShell>
  );
}

export default OtaPage;
