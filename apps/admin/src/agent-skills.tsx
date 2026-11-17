import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Input,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { agentTools } from '../../../packages/contracts/src/agent';
import {
  capabilityLabels,
  skillSchema,
  type SkillDefinition,
  type SkillView,
} from '../../../packages/contracts/src/agent-capabilities';

type Page = { items: SkillView[]; total: number; page: number };
type Editor = Omit<
  SkillDefinition,
  'requiredInputs' | 'optionalInputs' | 'deliverables' | 'checks' | 'examples'
> &
  Record<'requiredInputs' | 'optionalInputs' | 'deliverables' | 'checks' | 'examples', string>;
const arrayFields = [
  'requiredInputs',
  'optionalInputs',
  'deliverables',
  'checks',
  'examples',
] as const;
function editor(c: SkillDefinition): Editor {
  return {
    ...c,
    requiredInputs: c.requiredInputs.join('\n'),
    optionalInputs: c.optionalInputs.join('\n'),
    deliverables: c.deliverables.join('\n'),
    checks: c.checks.join('\n'),
    examples: c.examples.join('\n'),
  };
}
function definition(c: Editor): SkillDefinition {
  return skillSchema.parse({
    ...c,
    ...Object.fromEntries(
      arrayFields.map((k) => [
        k,
        c[k]
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean),
      ]),
    ),
  });
}
const empty: SkillDefinition = {
  code: '',
  name: '',
  category: '酒店运营',
  description: '',
  applicability: '',
  exclusions: '',
  requiredInputs: [],
  optionalInputs: [],
  instructions: '',
  tools: [],
  deliverables: [],
  checks: [],
  examples: [],
};

export default function AgentSkillsAdmin() {
  const [data, setData] = useState<Page>(),
    [page, setPage] = useState(1),
    [open, setOpen] = useState(false),
    [selected, setSelected] = useState<SkillView>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState<{
      instructions: string;
      unavailableTools: string[];
      characters: number;
    }>();
  const [form] = Form.useForm<Editor>();
  async function reload() {
    const v = await api<Page>('/admin/agent/skills?page=' + page);
    setData(v);
    return v;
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
  function edit(row?: SkillView, copy = false) {
    setSelected(copy ? undefined : row);
    setPreview(undefined);
    setError('');
    form.setFieldsValue(
      editor(
        row
          ? {
              ...row.draft,
              ...(copy
                ? { code: row.code.slice(0, 54) + '-copy', name: row.draft.name + ' 副本' }
                : {}),
            }
          : empty,
      ),
    );
    setOpen(true);
  }
  async function save(publish: boolean) {
    setBusy(true);
    setError('');
    try {
      const config = definition(await form.validateFields());
      let id = selected?.id;
      if (!id) {
        const result = await api<{ id: string; revision: number }>('/admin/agent/skills', 'POST', {
          revision: 0,
          config,
        });
        id = result.id;
        const created: SkillView = {
          id,
          code: config.code,
          revision: result.revision,
          enabled: false,
          currentVersionId: null,
          draft: config,
          versions: [],
        };
        setSelected(created);
        if (publish)
          await api('/admin/agent/skills/' + id + '/publish', 'POST', {
            revision: created.revision,
            config,
          });
      } else
        await api(
          '/admin/agent/skills/' + id + (publish ? '/publish' : ''),
          publish ? 'POST' : 'PATCH',
          { revision: selected!.revision, config },
        );
      const list = await reload();
      setSelected(list.items.find((s) => s.id === id));
      setNotice(publish ? '技能已发布' : '草稿已保存');
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(row: SkillView) {
    setBusy(true);
    setError('');
    try {
      await api('/admin/agent/skills/' + row.id + '/status', 'PATCH', {
        revision: row.revision,
        enabled: !row.enabled,
      });
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="技能管理"
      extra={
        <Space wrap>
          <Button disabled={busy} onClick={() => edit()}>
            新增技能
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              setBusy(true);
              setError('');
              void api('/admin/agent/skills/import-builtins', 'POST', {})
                .then(reload)
                .catch((e) => setError(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            添加酒店示例技能
          </Button>
        </Space>
      }
    >
      <p className="muted">
        按任务加载业务方法。发布版本不可改写，恢复旧版内容后可再次发布；已停用技能会阻止后续执行。
      </p>
      {error && <Alert type="error" message={error} showIcon />}
      {notice && <Alert type="success" message={notice} showIcon />}
      <Table
        rowKey="id"
        dataSource={data?.items}
        pagination={false}
        scroll={{ x: 760 }}
        columns={[
          {
            title: '名称',
            render: (_, r: SkillView) => (
              <>
                <strong>{r.draft.name}</strong>
                <div className="muted">{r.code}</div>
              </>
            ),
          },
          { title: '分类', render: (_, r: SkillView) => r.draft.category },
          {
            title: '发布版本',
            render: (_, r: SkillView) =>
              r.versions.find((v) => v.id === r.currentVersionId)?.version ?? '草稿',
          },
          {
            title: '状态',
            render: (_, r: SkillView) => (
              <Tag color={r.enabled ? 'success' : 'default'}>{r.enabled ? '已启用' : '未启用'}</Tag>
            ),
          },
          {
            title: '操作',
            render: (_, r: SkillView) => (
              <Space wrap>
                <Button size="small" disabled={busy} onClick={() => edit(r)}>
                  编辑
                </Button>
                <Button size="small" disabled={busy} onClick={() => edit(r, true)}>
                  复制
                </Button>
                <Button
                  size="small"
                  disabled={busy || !r.currentVersionId}
                  onClick={() => void toggle(r)}
                >
                  {r.enabled ? '停用' : '启用'}
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Space style={{ marginTop: 16 }}>
        <Button disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>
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
        destroyOnHidden
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        extra={
          <Space>
            <Button disabled={busy} onClick={() => void save(false)}>
              保存草稿
            </Button>
            <Button type="primary" loading={busy} onClick={() => void save(true)}>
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
                const v = selected.versions.find((v) => v.id === id);
                if (v) {
                  form.setFieldsValue(editor(v.config));
                  setPreview(undefined);
                }
              }}
            />
          </Form.Item>
        )}
        <Form name="agent-skill-editor" form={form} layout="vertical" disabled={busy}>
          <Form.Item name="name" label="技能名称" rules={[{ required: true }]}>
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item
            name="code"
            label="唯一标识"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{1,59}$/ }]}
          >
            <Input disabled={!!selected} placeholder="例如 hotel-promotion" maxLength={60} />
          </Form.Item>
          <Form.Item name="category" label="分类">
            <Input maxLength={60} />
          </Form.Item>
          {(
            [
              ['description', '简短说明'],
              ['applicability', '适用场景'],
              ['exclusions', '不适用场景'],
              ['requiredInputs', '必要资料（每行一项）'],
              ['optionalInputs', '可选资料（每行一项）'],
              ['instructions', '工作方法（Markdown）'],
              ['deliverables', '交付要求（每行一项）'],
              ['checks', '交付检查（每行一项）'],
              ['examples', '示例需求（每行一项）'],
            ] as const
          ).map(([name, label]) => (
            <Form.Item
              key={name}
              name={name}
              label={label}
              rules={
                ['description', 'applicability', 'instructions', 'deliverables'].includes(name)
                  ? [{ required: true }]
                  : []
              }
            >
              <Input.TextArea rows={name === 'instructions' ? 10 : 3} />
            </Form.Item>
          ))}
          <Form.Item name="tools" label="可使用的业务工具">
            <Checkbox.Group
              options={[...agentTools, 'propose_action'].map((value) => ({
                value,
                label:
                  capabilityLabels[value as keyof typeof capabilityLabels] ??
                  (
                    {
                      read_profile: '读取酒店资料',
                      find_materials: '查找素材',
                      read_creation: '读取创作版本',
                      generate_image: '生成图片',
                      revise_image: '调整图片',
                      get_job_result: '查询请求',
                      update_profile: '更新资料',
                      update_preferences: '更新偏好',
                      web_search: '联网搜索',
                      read_webpage: '阅读网页',
                      propose_action: '提出配图建议',
                    } as Record<string, string>
                  )[value],
              }))}
            />
          </Form.Item>
          <p className="muted">
            任务计划与交付工具由系统提供。业务工具仍须在助手配置中启用，并满足当前用户授权。
          </p>
        </Form>
        <Button
          disabled={busy}
          onClick={() => {
            void form
              .validateFields()
              .then(definition)
              .then((config) =>
                api<{ instructions: string; unavailableTools: string[]; characters: number }>(
                  '/admin/agent/skills/preview',
                  'POST',
                  config,
                ),
              )
              .then(setPreview)
              .catch((e) => setError(messageOf(e)));
          }}
        >
          校验与预览
        </Button>
        {preview && (
          <>
            <p>共 {preview.characters} 字符</p>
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
