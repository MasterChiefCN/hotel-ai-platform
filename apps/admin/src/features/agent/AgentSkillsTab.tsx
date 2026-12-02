import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Form, Input, Space, Switch, Table, Tag } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  SkillDefinition,
  SkillView,
} from '../../../../../packages/contracts/src/agent-capabilities';
import { CopyableId } from '../../design-system/components/CopyableId';
import { FilterBar } from '../../design-system/components/FilterBar';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';

interface SkillPage {
  items: SkillView[];
  total: number;
  page: number;
}

interface SkillPreview {
  config: SkillDefinition | null;
  metadata: Partial<SkillDefinition>;
  missingFields: string[];
  instructions: string;
  hasFrontmatter: boolean;
  existingSkillId?: string | null;
  characters: number;
  unavailableTools: string[];
}

type SkillFilter = 'ALL' | 'ENABLED' | 'AUTO' | 'DISABLED';

export function AgentSkillsTab() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SkillPage>({ items: [], total: 0, page: 1 });
  const [filter, setFilter] = useState<SkillFilter>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<SkillView | null>(null);
  const [fileName, setFileName] = useState('skill.md');
  const [markdown, setMarkdown] = useState('');
  const [metaCode, setMetaCode] = useState('');
  const [metaName, setMetaName] = useState('');
  const [metaDesc, setMetaDesc] = useState('');
  const [metaCategory, setMetaCategory] = useState('');
  const [preview, setPreview] = useState<SkillPreview | null>(null);
  const [studioError, setStudioError] = useState('');

  const loadSkills = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      setError('');
      try {
        setData(await api<SkillPage>(`/admin/agent/skills?page=${targetPage}`));
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading(false);
      }
    },
    [page],
  );

  useEffect(() => {
    void loadSkills(page);
  }, [page, loadSkills]);

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    return data.items.filter((row) => {
      if (filter === 'ENABLED' && !row.enabled) return false;
      if (filter === 'AUTO' && !row.autoSelectable) return false;
      if (filter === 'DISABLED' && row.enabled) return false;
      if (!term) return true;
      return `${row.config.name} ${row.code} ${row.config.category}`.toLowerCase().includes(term);
    });
  }, [data.items, filter, search]);

  function buildBody() {
    const metadata: Record<string, unknown> = {};
    if (metaCode.trim()) metadata.code = metaCode.trim();
    if (metaName.trim()) metadata.name = metaName.trim();
    if (metaDesc.trim()) metadata.description = metaDesc.trim();
    if (metaCategory.trim()) metadata.category = metaCategory.trim();
    return {
      fileName: fileName.trim() || 'skill.md',
      markdown,
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    };
  }

  function clearOverrides() {
    setMetaCode('');
    setMetaName('');
    setMetaDesc('');
    setMetaCategory('');
  }

  function openCreate() {
    setSelected(null);
    setFileName('skill.md');
    setMarkdown(
      '---\ncode: hotel-skill-example\nname: 示例技能\ndescription: 描述该技能适用的酒店场景\ncategory: 酒店运营\n---\n\n# 执行步骤\n\n1. 根据酒店实际资料给出真实建议。',
    );
    clearOverrides();
    setPreview(null);
    setStudioError('');
    setDrawerOpen(true);
  }

  async function handleFileImport(file: File) {
    setBusy(true);
    setError('');
    try {
      const content = await file.text();
      const targetName = /\.md$/i.test(file.name) ? file.name : `${file.name}.md`;
      const result = await api<SkillPreview>('/admin/agent/skills/import-preview', 'POST', {
        fileName: targetName,
        markdown: content,
      });
      setSelected(null);
      setFileName(targetName);
      setMarkdown(content);
      clearOverrides();
      setPreview(result);
      setStudioError('');
      setDrawerOpen(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function openEdit(row: SkillView) {
    setBusy(true);
    setStudioError('');
    try {
      const exported = await api<{ fileName: string; markdown: string }>(
        `/admin/agent/skills/${row.id}/export`,
      );
      setSelected(row);
      setFileName(exported.fileName);
      setMarkdown(exported.markdown);
      clearOverrides();
      setPreview(null);
      setDrawerOpen(true);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    setBusy(true);
    setStudioError('');
    try {
      const result = await api<SkillPreview>(
        '/admin/agent/skills/import-preview',
        'POST',
        buildBody(),
      );
      setPreview(result);
    } catch (e) {
      setStudioError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveSkill() {
    setBusy(true);
    setStudioError('');
    try {
      const body = { revision: selected?.revision ?? 0, ...buildBody() };
      if (selected) {
        await api(`/admin/agent/skills/${selected.id}`, 'PATCH', body);
      } else {
        await api('/admin/agent/skills', 'POST', body);
      }
      toast.success(selected ? '技能已保存' : '技能已新增，可在列表中启用');
      setDrawerOpen(false);
      await loadSkills(page);
    } catch (e) {
      setStudioError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function switchToExistingSkill() {
    if (!preview?.existingSkillId) return;
    setBusy(true);
    setStudioError('');
    try {
      const existing = await api<SkillView>(`/admin/agent/skills/${preview.existingSkillId}`);
      setSelected(existing);
      toast.info(`已切换至已有技能「${existing.config.name}」，保存将替换当前内容`);
    } catch (e) {
      setStudioError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(
    row: SkillView,
    patch: { enabled?: boolean; autoSelectable?: boolean },
  ) {
    setBusy(true);
    try {
      await api(`/admin/agent/skills/${row.id}/status`, 'PATCH', {
        revision: row.revision,
        ...patch,
      });
      toast.success(`已更新技能「${row.config.name}」状态`);
      await loadSkills(page);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function exportSkillFile(row: SkillView) {
    try {
      const res = await api<{ fileName: string; markdown: string }>(
        `/admin/agent/skills/${row.id}/export`,
      );
      const blob = new Blob([res.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(messageOf(e));
    }
  }

  async function deleteSkill(row: SkillView) {
    setBusy(true);
    try {
      await api(`/admin/agent/skills/${row.id}`, 'DELETE', { revision: row.revision });
      toast.success(`已永久删除「${row.config.name}」`);
      if (selected?.id === row.id) {
        setDrawerOpen(false);
        setSelected(null);
      }
      await loadSkills(page);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel-surface list-panel">
      {error && <Alert type="error" showIcon message={error} style={{ margin: 14 }} />}

      <FilterBar
        title="技能管理"
        count={data.total}
        pills={[
          { key: 'ALL', label: '全部', count: data.items.length },
          {
            key: 'ENABLED',
            label: '已启用',
            count: data.items.filter((s) => s.enabled).length,
          },
          {
            key: 'AUTO',
            label: '允许自动选用',
            count: data.items.filter((s) => s.autoSelectable).length,
          },
          {
            key: 'DISABLED',
            label: '未启用',
            count: data.items.filter((s) => !s.enabled).length,
          },
        ]}
        activePill={filter}
        onPillChange={(k) => setFilter(k as SkillFilter)}
        controls={
          <Space size={8} wrap>
            <Input
              aria-label="筛选技能"
              placeholder="搜索技能名称或标识…"
              prefix={<Icon name="search" size={14} />}
              allowClear
              style={{ width: 200 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label className="announcement-image-picker" aria-disabled={busy}>
              导入技能文件
              <input
                type="file"
                accept=".md,text/markdown"
                aria-label="导入技能文件"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleFileImport(file);
                }}
              />
            </label>
            <Button type="primary" icon={<Icon name="plus" size={14} />} onClick={openCreate}>
              新增技能
            </Button>
          </Space>
        }
      />

      <Table<SkillView>
        rowKey="id"
        loading={loading}
        dataSource={filteredItems}
        scroll={{ x: 720 }}
        pagination={{
          current: page,
          total: data.total,
          pageSize: 20,
          onChange: setPage,
        }}
        columns={[
          {
            title: '技能名称',
            key: 'name',
            render: (_, row) => (
              <div>
                <strong>{row.config.name}</strong>
                <div className="settings-note">
                  <CopyableId value={row.code} truncate={false} /> · {row.config.category}
                </div>
              </div>
            ),
          },
          {
            title: '自动选用',
            key: 'autoSelectable',
            width: 110,
            render: (_, row) => (
              <Switch
                aria-label={`允许自动选用「${row.config.name}」`}
                checked={row.autoSelectable}
                disabled={busy}
                onChange={(checked) => void toggleStatus(row, { autoSelectable: checked })}
              />
            ),
          },
          {
            title: '启用',
            key: 'enabled',
            width: 140,
            render: (_, row) => (
              <Space size={6}>
                <Switch
                  aria-label={`启用技能「${row.config.name}」`}
                  checked={row.enabled}
                  disabled={busy}
                  onChange={(checked) => void toggleStatus(row, { enabled: checked })}
                />
                <StatusBadge tone={row.enabled ? 'success' : 'neutral'}>
                  {row.enabled ? '已启用' : '未启用'}
                </StatusBadge>
              </Space>
            ),
          },
          {
            title: '操作',
            key: 'actions',
            width: 220,
            render: (_, row) => (
              <Space size={8}>
                <Button size="small" disabled={busy} onClick={() => void openEdit(row)}>
                  编辑
                </Button>
                <Button size="small" disabled={busy} onClick={() => void exportSkillFile(row)}>
                  导出
                </Button>
                <Button size="small" danger disabled={busy} onClick={() => void deleteSkill(row)}>
                  永久删除
                </Button>
              </Space>
            ),
          },
        ]}
      />

      <WorkDrawer
        open={drawerOpen}
        title={selected ? `编辑技能 · ${selected.config.name}` : '新增技能'}
        width={980}
        busy={busy}
        onClose={() => setDrawerOpen(false)}
        footer={
          <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
            <Space size={8}>
              <Button disabled={busy} onClick={() => void runPreview()}>
                校验与预览
              </Button>
            </Space>
            <Space size={8}>
              <Button disabled={busy} onClick={() => setDrawerOpen(false)}>
                关闭
              </Button>
              <Button
                type="primary"
                aria-label="保存技能"
                loading={busy}
                disabled={busy || !markdown.trim()}
                onClick={() => void saveSkill()}
              >
                保存技能
              </Button>
            </Space>
          </Space>
        }
      >
        {studioError && (
          <Alert type="error" showIcon message={studioError} style={{ marginBottom: 14 }} />
        )}

        <div className="skill-studio-grid">
          <Form layout="vertical" component="div">
            <Form.Item label="文件名" required>
              <Input
                aria-label="文件名"
                value={fileName}
                disabled={busy}
                onChange={(e) => setFileName(e.target.value)}
              />
            </Form.Item>

            <Form.Item label="技能 Markdown" required>
              <Input.TextArea
                aria-label="技能 Markdown"
                rows={16}
                style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}
                value={markdown}
                disabled={busy}
                onChange={(e) => setMarkdown(e.target.value)}
              />
            </Form.Item>

            <details>
              <summary style={{ cursor: 'pointer', marginBottom: 10 }}>
                可选元信息覆盖（仅当 Markdown 未含 YAML 头时填写）
              </summary>
              <div className="form-grid">
                <Form.Item label="技能标识（code）">
                  <Input
                    aria-label="技能标识"
                    placeholder="从文件头读取"
                    disabled={busy || Boolean(selected)}
                    value={metaCode}
                    onChange={(e) => setMetaCode(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="技能名称">
                  <Input
                    aria-label="技能名称"
                    placeholder="从文件头或一级标题读取"
                    value={metaName}
                    disabled={busy}
                    onChange={(e) => setMetaName(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="所属分类">
                  <Input
                    aria-label="技能分类"
                    placeholder="酒店运营"
                    value={metaCategory}
                    disabled={busy}
                    onChange={(e) => setMetaCategory(e.target.value)}
                  />
                </Form.Item>
              </div>
              <Form.Item label="简短说明">
                <Input
                  aria-label="技能简短说明"
                  placeholder="从文件头读取"
                  value={metaDesc}
                  disabled={busy}
                  onChange={(e) => setMetaDesc(e.target.value)}
                />
              </Form.Item>
            </details>
          </Form>

          <aside className="skill-studio-preview" aria-label="技能解析预览">
            <strong>校验与解析预览</strong>
            {!preview ? (
              <p className="settings-note">
                点击底部「校验与预览」，确认 文件头、必填字段和工具依赖无误后再保存。
              </p>
            ) : (
              <>
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <span>正文长度：共 {preview.characters} 字符</span>
                  <StatusBadge tone={preview.missingFields.length === 0 ? 'success' : 'warning'}>
                    {preview.missingFields.length === 0 ? '格式校验通过' : '缺少必填头字段'}
                  </StatusBadge>
                </div>

                {preview.missingFields.length > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    message={`请在 YAML 文件头或左侧覆盖字段补齐：${preview.missingFields.join('、')}`}
                  />
                )}

                {!selected && preview.existingSkillId && (
                  <Alert
                    type="info"
                    showIcon
                    message="平台已存在相同 code 的技能"
                    action={
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => void switchToExistingSkill()}
                      >
                        更新已有技能
                      </Button>
                    }
                  />
                )}

                {preview.unavailableTools.length > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    message={`以下声明工具尚未在“助手设置”开启：${preview.unavailableTools.join('、')}`}
                  />
                )}

                {preview.config && (
                  <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                    <div>
                      <strong>名称：</strong>
                      {preview.config.name}（
                      <span className="code-text">{preview.config.code}</span>）
                    </div>
                    <div>
                      <strong>说明：</strong>
                      {preview.config.description}
                    </div>
                    <div>
                      <strong>分类：</strong>
                      {preview.config.category}
                    </div>
                    <div>
                      <strong>工具白名单：</strong>
                      {preview.config.tools.length > 0 ? (
                        <Space size={4} wrap>
                          {preview.config.tools.map((t) => (
                            <Tag key={t}>{t}</Tag>
                          ))}
                        </Space>
                      ) : (
                        '仅使用对话内置能力'
                      )}
                    </div>
                  </div>
                )}

                <pre
                  className="visual-published-preview"
                  style={{ maxHeight: 320, overflow: 'auto' }}
                >
                  {preview.instructions}
                </pre>
              </>
            )}
          </aside>
        </div>
      </WorkDrawer>
    </div>
  );
}
