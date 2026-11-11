import { useEffect, useRef, useState } from 'react';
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
  Tag,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  operationFieldLabels,
  operationNodeRuleLabel,
  operationScenes,
  type AdminOperationTemplate,
  type OperationConfig,
  type OperationNode,
} from '../../../packages/contracts/src/operations';
import type { GenerationModel } from '../../../packages/contracts/src/generation';
type Values = Omit<OperationConfig, 'styles' | 'sections'> & {
  stylesText: string;
  sectionsText: string;
};
export default function OperationsAdmin() {
  const [templates, setTemplates] = useState<AdminOperationTemplate[]>([]),
    [nodes, setNodes] = useState<OperationNode[]>([]),
    [models, setModels] = useState<GenerationModel[]>([]),
    [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState(''),
    [viewVersion, setViewVersion] = useState(''),
    [sort, setSort] = useState(0);
  const [form] = Form.useForm<Values>(),
    alive = useRef(true),
    lock = useRef(false),
    serial = useRef(0);
  const current = templates.find((t) => t.id === selected);
  async function load() {
    const n = ++serial.current;
    try {
      const [t, m, nodes] = await Promise.all([
        api<AdminOperationTemplate[]>('/admin/operations/templates'),
        api<GenerationModel[]>('/generations/models'),
        api<OperationNode[]>('/admin/operations/nodes'),
      ]);
      if (alive.current && n === serial.current) {
        setTemplates(t);
        setNodes(nodes);
        setModels(m.filter((m) => m.kind === 'text'));
        setSelected((id) => (t.some((t) => t.id === id) ? id : (t[0]?.id ?? '')));
      }
    } catch (e) {
      if (alive.current && n === serial.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      serial.current++;
    };
  }, []);
  useEffect(() => {
    if (!current) return;
    const c = current.draft ?? current.versions[0]!.config;
    form.setFieldsValue({
      ...c,
      stylesText: c.styles.join('\n'),
      sectionsText: c.sections.join('\n'),
    });
    setSort(current.sort);
    setPreview('');
    setViewVersion('');
  }, [selected, current?.revision, form]);
  async function action(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function config(): Promise<OperationConfig> {
    const { stylesText, sectionsText, ...c } = await form.validateFields();
    return {
      ...c,
      defaultModelId: c.defaultModelId ?? null,
      styles: stylesText
        .split(/[\n,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      sections: sectionsText
        .split(/[\n,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }
  function write(kind: 'versions' | 'publish' | 'settings', body: object) {
    return action(async () => {
      const result = await api<AdminOperationTemplate[]>(
        '/admin/operations/templates/' + current!.id + (kind === 'settings' ? '' : '/' + kind),
        kind === 'settings' ? 'PATCH' : 'POST',
        { revision: current!.revision, ...body },
      );
      if (alive.current) {
        setTemplates(result);
        setNotice(kind === 'publish' ? '运营模板已发布' : '运营模板已保存');
      }
    });
  }
  return (
    <div className="module-stack operation-admin">
      {error && <Alert type="error" showIcon message={error} />}{' '}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Space wrap>
        <Button disabled={busy} onClick={() => void load()}>
          刷新运营模板
        </Button>
        <span className="settings-note">预览仅组装文本；发布不会调用模型。</span>
      </Space>
      <div className="visual-admin-layout">
        <Card className="visual-template-sidebar" title="运营场景" loading={!templates.length}>
          <div className="visual-template-list">
            {templates.map((t) => (
              <button
                key={t.id}
                disabled={busy}
                className={'visual-template-item ' + (selected === t.id ? 'selected' : '')}
                onClick={() => setSelected(t.id)}
              >
                <span>
                  <strong>{t.versions[0]?.config.name}</strong>
                  <small>
                    {operationScenes.find((s) => s.id === t.scene)?.name} · v
                    {t.versions[0]?.version}
                  </small>
                </span>
                <span>
                  <Tag color={t.enabled ? 'success' : 'default'}>
                    {t.enabled ? '已启用' : '已停用'}
                  </Tag>
                  {t.draft && <Tag>有草稿</Tag>}
                </span>
              </button>
            ))}
          </div>
        </Card>
        {current && (
          <div className="module-stack">
            <Card
              title={current.versions[0]!.config.name + ' · 运营模板'}
              extra={
                <Space>
                  <span>启用场景</span>
                  <Switch
                    checked={current.enabled}
                    disabled={busy}
                    onChange={(enabled) => void write('settings', { enabled, sort: current.sort })}
                  />
                </Space>
              }
            >
              <Form form={form} layout="vertical" disabled={busy}>
                <div className="form-grid">
                  <Form.Item name="name" label="场景名称" rules={[{ required: true }, { max: 80 }]}>
                    <Input maxLength={80} />
                  </Form.Item>
                  <Form.Item name="description" label="场景说明" rules={[{ max: 200 }]}>
                    <Input maxLength={200} />
                  </Form.Item>
                </div>
                <Form.Item
                  name="prompt"
                  label="场景提示词"
                  rules={[{ required: true }, { max: 2000 }]}
                >
                  <Input.TextArea rows={5} maxLength={2000} />
                </Form.Item>
                <Form.List name="fields">
                  {(fields, { add, remove }) => (
                    <>
                      <h3>创作表单字段</h3>
                      <div className="operation-admin-fields">
                        {fields.map(({ key, name }) => (
                          <div key={key}>
                            <Form.Item
                              name={[name, 'key']}
                              label="字段"
                              rules={[{ required: true }]}
                            >
                              <Select
                                options={Object.entries(operationFieldLabels).map(
                                  ([value, label]) => ({ value, label }),
                                )}
                              />
                            </Form.Item>
                            <Form.Item
                              name={[name, 'label']}
                              label="显示名称"
                              rules={[{ required: true }, { max: 40 }]}
                            >
                              <Input maxLength={40} />
                            </Form.Item>
                            <Form.Item
                              name={[name, 'required']}
                              valuePropName="checked"
                              label="校验"
                            >
                              <Checkbox>必填</Checkbox>
                            </Form.Item>
                            <Button disabled={busy} onClick={() => remove(name)}>
                              移除字段
                            </Button>
                          </div>
                        ))}
                      </div>
                      <Button
                        disabled={busy || fields.length >= 8}
                        onClick={() =>
                          add({ key: 'requirements', label: '补充要求', required: false })
                        }
                      >
                        添加字段
                      </Button>
                    </>
                  )}
                </Form.List>
                <Form.Item
                  name="sectionsText"
                  label="结果分段（每行一个标题）"
                  rules={[{ required: true }]}
                >
                  <Input.TextArea rows={5} />
                </Form.Item>
                <div className="form-grid">
                  <Form.Item
                    name="stylesText"
                    label="可选风格（每行一个）"
                    rules={[{ required: true }]}
                  >
                    <Input.TextArea rows={3} />
                  </Form.Item>
                  <Form.Item
                    name="defaultStyle"
                    label="默认风格"
                    rules={[{ required: true }, { max: 30 }]}
                  >
                    <Input maxLength={30} />
                  </Form.Item>
                </div>
                <Form.Item name="defaultModelId" label="默认文本模型">
                  <Select
                    allowClear
                    placeholder="使用可用文本模型"
                    options={models.map((m) => ({ value: m.id, label: m.name }))}
                  />
                </Form.Item>
                <Space wrap>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void action(async () => {
                        const c = await config();
                        const t = await api<AdminOperationTemplate[]>(
                          '/admin/operations/templates/' + current.id + '/versions',
                          'POST',
                          { revision: current.revision, config: c },
                        );
                        if (alive.current) {
                          setTemplates(t);
                          setNotice('草稿已保存');
                        }
                      })
                    }
                  >
                    保存运营草稿
                  </Button>
                  <Button
                    type="primary"
                    disabled={busy || !current.draft}
                    onClick={() => void write('publish', {})}
                  >
                    发布运营模板
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void action(async () => {
                        const p = await api<{ prompt: string }>(
                          '/admin/operations/templates/preview',
                          'POST',
                          { scene: current.scene, config: await config() },
                        );
                        if (alive.current) setPreview(p.prompt);
                      })
                    }
                  >
                    预览运营模板
                  </Button>
                </Space>
              </Form>
              {preview && <pre className="visual-published-preview">{preview}</pre>}
            </Card>
            <Card title="展示排序">
              <Space wrap>
                <InputNumber
                  aria-label="运营模板排序"
                  min={0}
                  max={1000}
                  value={sort}
                  disabled={busy}
                  onChange={(v) => setSort(v ?? 0)}
                />
                <Button
                  disabled={busy || sort === current.sort}
                  onClick={() => void write('settings', { enabled: current.enabled, sort })}
                >
                  保存运营排序
                </Button>
              </Space>
            </Card>
            <Card title="运营模板已发布版本">
              <Select
                aria-label="查看运营模板历史版本"
                value={viewVersion || current.versions[0]?.id}
                onChange={setViewVersion}
                options={current.versions.map((v) => ({
                  value: v.id,
                  label:
                    'v' +
                    v.version +
                    ' · ' +
                    new Date(v.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
                }))}
              />
              <pre className="visual-published-preview">
                {JSON.stringify(
                  (current.versions.find((v) => v.id === viewVersion) ?? current.versions[0])
                    ?.config,
                  null,
                  2,
                )}
              </pre>
            </Card>
          </div>
        )}
      </div>
      <Card title="营销节点">
        <p className="settings-note">
          固定公历节点填写月/日；农历、节气、每月第几个周与季节区间由系统按年份实时换算，月/日留空。
        </p>
        <div className="operation-admin-nodes">
          {nodes.map((n) => (
            <div className="operation-admin-node" key={n.id}>
              <label>
                节点名称
                <Input
                  aria-label={n.id + ' 节点名称'}
                  value={n.name}
                  maxLength={40}
                  disabled={busy}
                  onChange={(e) =>
                    setNodes((rows) =>
                      rows.map((r) => (r.id === n.id ? { ...r, name: e.target.value } : r)),
                    )
                  }
                />
              </label>
              <label>
                说明
                <Input
                  value={n.description}
                  maxLength={200}
                  disabled={busy}
                  onChange={(e) =>
                    setNodes((rows) =>
                      rows.map((r) => (r.id === n.id ? { ...r, description: e.target.value } : r)),
                    )
                  }
                />
              </label>
              <label>
                通用打法（点节点时预填到补充要求）
                <Input.TextArea
                  rows={3}
                  maxLength={600}
                  value={n.brief ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    setNodes((rows) =>
                      rows.map((r) => (r.id === n.id ? { ...r, brief: e.target.value } : r)),
                    )
                  }
                />
              </label>
              {n.rule !== null && (
                <p className="settings-note">日期按规则换算：{operationNodeRuleLabel(n.rule)}</p>
              )}
              <Space wrap>
                <InputNumber
                  aria-label={n.id + ' 月'}
                  min={1}
                  max={12}
                  value={n.month}
                  placeholder="月"
                  disabled={busy || n.rule !== null}
                  onChange={(v) =>
                    setNodes((rows) => rows.map((r) => (r.id === n.id ? { ...r, month: v } : r)))
                  }
                />
                <InputNumber
                  aria-label={n.id + ' 日'}
                  min={1}
                  max={31}
                  value={n.day}
                  placeholder="日"
                  disabled={busy || n.rule !== null}
                  onChange={(v) =>
                    setNodes((rows) => rows.map((r) => (r.id === n.id ? { ...r, day: v } : r)))
                  }
                />
                <InputNumber
                  aria-label={n.id + ' 排序'}
                  min={0}
                  max={1000}
                  value={n.sort}
                  disabled={busy}
                  onChange={(v) =>
                    setNodes((rows) =>
                      rows.map((r) => (r.id === n.id ? { ...r, sort: v ?? 0 } : r)),
                    )
                  }
                />
                <Switch
                  aria-label={n.name + ' 启用'}
                  checked={n.enabled}
                  disabled={busy}
                  onChange={(enabled) =>
                    setNodes((rows) => rows.map((r) => (r.id === n.id ? { ...r, enabled } : r)))
                  }
                />
                <Button
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      const { id, ...body } = n;
                      // date 由后端换算，保存时不回传
                      const rows = await api<OperationNode[]>(
                        '/admin/operations/nodes/' + id,
                        'PATCH',
                        { ...body, date: undefined },
                      );
                      if (alive.current) {
                        setNodes(rows);
                        setNotice('营销节点已保存');
                      }
                    })
                  }
                >
                  保存节点
                </Button>
              </Space>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
