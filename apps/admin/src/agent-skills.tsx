import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Drawer, Form, Input, Select, Space, Switch, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type {
  SkillDefinition,
  SkillView,
} from '../../../packages/contracts/src/agent-capabilities';

type Page = { items: SkillView[]; total: number; page: number };
type Preview = {
  existingSkillId?: string | null;
  config: SkillDefinition | null;
  metadata: Partial<SkillDefinition>;
  missingFields: string[];
  instructions: string;
  characters: number;
  unavailableTools: string[];
};
const emptyMetadata = { code: '', name: '', description: '', category: '' };

export default function AgentSkillsAdmin() {
  const [data, setData] = useState<Page>();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<SkillView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [fileName, setFileName] = useState('skill.md');
  const [metadata, setMetadata] = useState(emptyMetadata);
  const [preview, setPreview] = useState<Preview>();
  const fileInput = useRef<HTMLInputElement>(null);
  const hasHeader = /^\uFEFF?---[ \t]*\r?\n/.test(markdown);
  async function reload() {
    const result = await api<Page>('/admin/agent/skills?page=' + page);
    setData(result);
    return result;
  }
  useEffect(() => {
    let alive = true;
    void api<Page>('/admin/agent/skills?page=' + page)
      .then((v) => {
        if (alive) setData(v);
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, [page]);
  function body() {
    return {
      fileName,
      markdown,
      ...(hasHeader
        ? {}
        : { metadata: Object.fromEntries(Object.entries(metadata).filter(([, v]) => v.trim())) }),
    };
  }
  async function inspect() {
    const result = await api<Preview>('/admin/agent/skills/import-preview', 'POST', body());
    setPreview(result);
    return result;
  }
  async function edit(row?: SkillView) {
    setError('');
    setPreview(undefined);
    setSelected(row);
    setMetadata(emptyMetadata);
    if (row) {
      setBusy(true);
      try {
        const source = await api<{ fileName: string; markdown: string }>(
          '/admin/agent/skills/' + row.id + '/export',
        );
        setFileName(source.fileName);
        setMarkdown(source.markdown);
        setOpen(true);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setBusy(false);
      }
    } else {
      setFileName('skill.md');
      setMarkdown('');
      setOpen(true);
    }
  }
  async function importFile(file: File) {
    setError('');
    setPreview(undefined);
    try {
      if (!/\.md$/i.test(file.name) || file.size > 64 * 1024)
        throw new Error('请选择不超过 64 KiB 的 .md 文件');
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const result = await api<Preview>('/admin/agent/skills/import-preview', 'POST', {
        fileName: file.name,
        markdown: source,
      });
      setFileName(file.name);
      setMarkdown(source);
      setPreview(result);
      setSelected(undefined);
      setMetadata({
        code: result.metadata.code ?? '',
        name: result.metadata.name ?? '',
        description: result.metadata.description ?? '',
        category: result.metadata.category ?? '',
      });
      setOpen(true);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  async function save(publish: boolean) {
    setBusy(true);
    setError('');
    try {
      const checked = await inspect();
      if (!checked.config) throw new Error('请补齐唯一标识、技能名称和简短说明');
      if (checked.existingSkillId && checked.existingSkillId !== selected?.id)
        throw new Error('技能标识已存在，请先选择作为已有技能的新草稿');
      let current = selected;
      if (!current) {
        const created = await api<{ id: string; revision: number }>('/admin/agent/skills', 'POST', {
          revision: 0,
          ...body(),
        });
        current = {
          ...created,
          code: checked.config.code,
          enabled: false,
          autoSelectable: false,
          currentVersionId: null,
          draft: checked.config,
          versions: [],
        };
        setSelected(current);
        if (publish)
          await api('/admin/agent/skills/' + current.id + '/publish', 'POST', {
            revision: current.revision,
            ...body(),
          });
      } else
        await api(
          '/admin/agent/skills/' + current.id + (publish ? '/publish' : ''),
          publish ? 'POST' : 'PATCH',
          { revision: current.revision, ...body() },
        );
      await reload();
      setNotice(publish ? '技能已发布并启用' : '草稿已保存');
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function updateStatus(
    row: SkillView,
    settings: { enabled?: boolean; autoSelectable?: boolean },
  ) {
    setBusy(true);
    setError('');
    try {
      await api('/admin/agent/skills/' + row.id + '/status', 'PATCH', {
        revision: row.revision,
        ...settings,
      });
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: SkillView) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/admin/agent/skills/' + row.id, 'DELETE', { revision: row.revision });
      setNotice('已永久删除「' + row.draft.name + '」');
      const result = await reload();
      if (!result.items.length && page > 1) setPage(page - 1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function download(row: SkillView) {
    try {
      const result = await api<{ fileName: string; markdown: string }>(
        '/admin/agent/skills/' + row.id + '/export',
      );
      const url = URL.createObjectURL(
        new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = result.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <Card
      title="技能管理"
      extra={
        <Space wrap>
          <Button disabled={busy} onClick={() => void edit()}>
            新增技能
          </Button>
          <Button type="primary" disabled={busy} onClick={() => fileInput.current?.click()}>
            导入 Markdown
          </Button>
          <input
            ref={fileInput}
            type="file"
            aria-label="导入技能文件"
            accept=".md,text/markdown"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
          />
        </Space>
      }
    >
      <p className="muted">
        上传 .md
        文件维护技能。发布后用户可手动启用，或让助手从允许自动选用的技能中选择。永久删除会移除全部版本。
      </p>
      {error && <Alert type="error" message={error} showIcon />}
      {notice && <Alert type="success" message={notice} showIcon />}
      <Table
        rowKey="id"
        dataSource={data?.items}
        pagination={false}
        scroll={{ x: 900 }}
        locale={{ emptyText: '暂无技能，请导入 Markdown 文件' }}
        columns={[
          {
            title: '名称',
            render: (_, row: SkillView) => (
              <>
                <strong>{row.draft.name}</strong>
                <div className="muted">{row.code}</div>
              </>
            ),
          },
          { title: '分类', render: (_, row: SkillView) => row.draft.category },
          {
            title: '发布版本',
            render: (_, row: SkillView) =>
              row.versions.find((v) => v.id === row.currentVersionId)?.version ?? '草稿',
          },
          {
            title: '状态',
            render: (_, row: SkillView) => (
              <Tag color={row.enabled ? 'success' : 'default'}>
                {row.enabled ? '已启用' : '未启用'}
              </Tag>
            ),
          },
          {
            title: '自动选用',
            render: (_, row: SkillView) => (
              <Switch
                size="small"
                checked={row.autoSelectable}
                disabled={busy || !row.currentVersionId}
                aria-label={'允许自动选用「' + row.draft.name + '」'}
                onChange={(autoSelectable) => void updateStatus(row, { autoSelectable })}
              />
            ),
          },
          {
            title: '操作',
            render: (_, row: SkillView) => (
              <Space wrap>
                <Button size="small" disabled={busy} onClick={() => void edit(row)}>
                  编辑
                </Button>
                <Button size="small" disabled={busy} onClick={() => void download(row)}>
                  导出 .md
                </Button>
                <Button
                  size="small"
                  disabled={busy || !row.currentVersionId}
                  onClick={() => void updateStatus(row, { enabled: !row.enabled })}
                >
                  {row.enabled ? '停用' : '启用'}
                </Button>
                <Button size="small" danger disabled={busy} onClick={() => void remove(row)}>
                  永久删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Space wrap style={{ marginTop: 16 }}>
        <Button disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>
          上一页
        </Button>
        <span>
          第 {page} 页，共 {data?.total ?? 0} 项
        </span>
        <Button
          disabled={!data || page * 20 >= data.total || busy}
          onClick={() => setPage(page + 1)}
        >
          下一页
        </Button>
        <Button disabled={busy} onClick={() => void reload().catch((e) => setError(messageOf(e)))}>
          刷新
        </Button>
      </Space>
      <Drawer
        title={selected ? '编辑技能 · ' + selected.draft.name : '新增技能'}
        open={open}
        width={760}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        extra={
          <Space>
            <Button disabled={busy || !markdown.trim()} onClick={() => void save(false)}>
              保存草稿
            </Button>
            <Button
              type="primary"
              loading={busy}
              disabled={!markdown.trim()}
              onClick={() => void save(true)}
            >
              发布技能
            </Button>
          </Space>
        }
      >
        {error && <Alert type="error" message={error} showIcon />}
        {selected && (
          <Form.Item label="发布历史">
            <Select
              style={{ width: '100%' }}
              placeholder="选择旧版本载入编辑器，再保存或发布"
              options={selected.versions.map((v) => ({
                value: v.id,
                label: `V${v.version} · ${new Date(v.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
              }))}
              onChange={(id) => {
                const version = selected.versions.find((v) => v.id === id);
                if (version) {
                  // Exporting a historical definition uses a JSON endpoint, without altering the version.
                  setBusy(true);
                  void api<{ fileName: string; markdown: string }>(
                    '/admin/agent/skills/' +
                      selected.id +
                      '/export?versionId=' +
                      encodeURIComponent(id),
                  )
                    .then((v) => {
                      setMarkdown(v.markdown);
                      setFileName(v.fileName);
                      setPreview(undefined);
                    })
                    .catch((e) => setError(messageOf(e)))
                    .finally(() => setBusy(false));
                }
              }}
            />
          </Form.Item>
        )}
        <Form layout="vertical" disabled={busy}>
          <Form.Item label="文件名" htmlFor="skill-file-name">
            <Input
              id="skill-file-name"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="技能 Markdown" htmlFor="skill-markdown">
            <Input.TextArea
              id="skill-markdown"
              rows={18}
              value={markdown}
              onChange={(e) => {
                setMarkdown(e.target.value);
                setPreview(undefined);
              }}
              placeholder="上传 .md 文件，或粘贴 Markdown 工作方法。文件头可声明 code、name、description、category、tools。"
            />
          </Form.Item>
          {!hasHeader && (
            <>
              <p className="muted">此文件没有元数据文件头，请补充以下信息。</p>
              {(
                [
                  ['code', '唯一标识'],
                  ['name', '技能名称'],
                  ['description', '简短说明'],
                  ['category', '分类'],
                ] as const
              ).map(([key, label]) => (
                <Form.Item key={key} label={label} htmlFor={'skill-' + key}>
                  <Input
                    id={'skill-' + key}
                    disabled={key === 'code' && !!selected}
                    value={metadata[key]}
                    onChange={(e) => {
                      setMetadata({ ...metadata, [key]: e.target.value });
                      setPreview(undefined);
                    }}
                  />
                </Form.Item>
              ))}
            </>
          )}
          <p className="muted">
            在文件头的 tools 声明业务工具。可填写 keywords，帮助助手匹配适用的任务。
          </p>
        </Form>
        <Button
          disabled={busy || !markdown.trim()}
          onClick={() => {
            setError('');
            void inspect().catch((e) => setError(messageOf(e)));
          }}
        >
          校验与预览
        </Button>
        {preview && (
          <>
            {preview.existingSkillId && preview.existingSkillId !== selected?.id && (
              <Alert
                type="warning"
                message="相同标识的技能已存在，可将本次导入内容保存为该技能的新草稿。"
                action={
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void api<SkillView>('/admin/agent/skills/' + preview.existingSkillId)
                        .then(setSelected)
                        .catch((e) => setError(messageOf(e)))
                        .finally(() => setBusy(false));
                    }}
                  >
                    作为已有技能的新草稿
                  </Button>
                }
              />
            )}
            <p>共 {preview.characters} 字符</p>
            {preview.config && (
              <p>
                <strong>{preview.config.name}</strong> · {preview.config.code}
                <br />
                {preview.config.description}
              </p>
            )}
            {!!preview.missingFields.length && (
              <Alert type="warning" message={'请补齐：' + preview.missingFields.join('、')} />
            )}
            {!!preview.unavailableTools.length && (
              <Alert
                type="warning"
                message={'以下工具尚未在助手配置中启用：' + preview.unavailableTools.join('、')}
              />
            )}
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {preview.instructions}
            </pre>
          </>
        )}
      </Drawer>
    </Card>
  );
}
