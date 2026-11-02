import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, InputNumber, Select, Space, Switch, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  visualScenes,
  type AdminVisualTemplate,
  type VisualConfig,
} from '../../../packages/contracts/src/visual-factory';
import type { GenerationModel } from '../../../packages/contracts/src/generation';
import { PageHeading } from './ui';
type Values = Omit<VisualConfig, 'styles'> & { stylesText: string };
export default function VisualFactoryAdmin({ embedded = false }: { embedded?: boolean }) {
  const [templates, setTemplates] = useState<AdminVisualTemplate[]>([]),
    [models, setModels] = useState<GenerationModel[]>([]);
  const [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState('');
  const [viewVersion, setViewVersion] = useState(''),
    [sort, setSort] = useState(0),
    [form] = Form.useForm<Values>();
  const serial = useRef(0);
  const current = templates.find((t) => t.id === selected);
  async function load() {
    const token = ++serial.current;
    try {
      const [t, m] = await Promise.all([
        api<AdminVisualTemplate[]>('/admin/visual-factory/templates'),
        api<GenerationModel[]>('/generations/models'),
      ]);
      if (token === serial.current) {
        setTemplates(t);
        setModels(m.filter((m) => m.kind === 'image-generation'));
        setSelected((id) => (t.some((t) => t.id === id) ? id : (t[0]?.id ?? '')));
      }
    } catch (e) {
      if (token === serial.current) setError(messageOf(e));
    }
  }
  useEffect(() => {
    void load();
    return () => {
      serial.current++;
    };
  }, []);
  useEffect(() => {
    if (!current) return;
    const c = current.draft ?? current.versions[0]!.config;
    form.setFieldsValue({ ...c, stylesText: c.styles.join('\n') });
    setSort(current.sort);
    setPreview('');
    setViewVersion('');
  }, [selected, current?.revision, form]);
  async function config(): Promise<VisualConfig> {
    const { stylesText, ...v } = await form.validateFields();
    return {
      ...v,
      defaultModelId: v.defaultModelId ?? null,
      styles: stylesText
        .split(/[\n,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }
  async function action(fn: () => Promise<AdminVisualTemplate[]>, message: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setTemplates(await fn());
      setNotice(message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function showPreview() {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ prompt: string }>('/admin/visual-factory/templates/preview', 'POST', {
        scene: current.scene,
        config: await config(),
      });
      setPreview(r.prompt);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!embedded && (
        <PageHeading
          title="创作模板"
          description="管理视图工厂的酒店场景、风格与提示词版本。"
          actions={
            <Button disabled={busy} onClick={() => void load()}>
              刷新
            </Button>
          }
        />
      )}
      {embedded && (
        <Button disabled={busy} onClick={() => void load()}>
          刷新图片模板
        </Button>
      )}
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      <div className="visual-admin-layout">
        <Card title="场景与用途" loading={!templates.length}>
          <div className="visual-template-list">
            {templates.map((t) => (
              <button
                key={t.id}
                disabled={busy}
                className={'visual-template-item ' + (selected === t.id ? 'selected' : '')}
                onClick={() => {
                  setSelected(t.id);
                  setNotice('');
                  setError('');
                }}
              >
                <span>
                  <strong>{t.versions[0]?.config.name}</strong>
                  <small>
                    {visualScenes.find((s) => s.id === t.scene)?.name} · v{t.versions[0]?.version}
                  </small>
                </span>
                <span className="visual-template-badges">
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
              title={current.versions[0]!.config.name + ' · 模板配置'}
              extra={
                <Space>
                  <span>启用此用途</span>
                  <Switch
                    checked={current.enabled}
                    disabled={busy}
                    onChange={(enabled) =>
                      void action(
                        () =>
                          api('/admin/visual-factory/templates/' + current.id, 'PATCH', {
                            revision: current.revision,
                            enabled,
                            sort: current.sort,
                          }),
                        enabled ? '模板已启用' : '模板已停用，历史作品保留',
                      )
                    }
                  />
                </Space>
              }
            >
              <p className="settings-note">
                编辑并保存草稿后发布新版本。已排队任务与历史创作继续使用原版本；模板预览只组装文本。
              </p>
              <Form form={form} layout="vertical" disabled={busy}>
                <div className="form-grid">
                  <Form.Item name="name" label="用途名称" rules={[{ required: true }, { max: 80 }]}>
                    <Input maxLength={80} />
                  </Form.Item>
                  <Form.Item name="description" label="用途说明" rules={[{ max: 200 }]}>
                    <Input maxLength={200} />
                  </Form.Item>
                </div>
                <Form.Item
                  name="prompt"
                  label="场景提示词"
                  rules={[{ required: true }, { max: 3000 }]}
                >
                  <Input.TextArea rows={6} maxLength={3000} showCount />
                </Form.Item>
                <p className="settings-note">
                  实景/菜品保留规则由服务端统一附加。用户输入不会保存在公共模板中。
                </p>
                <div className="form-grid">
                  <Form.Item
                    name="stylesText"
                    label="可选风格（每行一个，最多 8 个）"
                    rules={[{ required: true }]}
                  >
                    <Input.TextArea rows={4} />
                  </Form.Item>
                  <div>
                    <Form.Item
                      name="defaultStyle"
                      label="默认风格"
                      rules={[{ required: true }, { max: 30 }]}
                    >
                      <Input maxLength={30} />
                    </Form.Item>
                    <Form.Item name="defaultModelId" label="默认图片模型">
                      <Select
                        allowClear
                        placeholder="未指定时使用可用模型"
                        options={models
                          .filter(
                            (m) =>
                              (current.scene !== 'room' && current.scene !== 'food') ||
                              m.maxReferenceImages > 0,
                          )
                          .map((m) => ({ value: m.id, label: m.name }))}
                      />
                    </Form.Item>
                  </div>
                </div>
                <Space wrap>
                  <Button onClick={() => void showPreview()} disabled={busy}>
                    预览提示词
                  </Button>
                  <Button
                    aria-label="保存草稿"
                    onClick={() =>
                      void action(
                        async () =>
                          api(
                            '/admin/visual-factory/templates/' + current.id + '/versions',
                            'POST',
                            { revision: current.revision, config: await config() },
                          ),
                        '草稿已保存，发布后对新创作生效',
                      )
                    }
                    loading={busy}
                  >
                    保存草稿
                  </Button>
                  <Button
                    type="primary"
                    disabled={busy || !current.draft}
                    onClick={() =>
                      void action(
                        () =>
                          api(
                            '/admin/visual-factory/templates/' + current.id + '/publish',
                            'POST',
                            { revision: current.revision },
                          ),
                        '新版本已发布',
                      )
                    }
                  >
                    发布已保存草稿
                  </Button>
                </Space>
              </Form>
              {preview && (
                <div className="visual-prompt-preview">
                  <h3>组装预览</h3>
                  <pre>{preview}</pre>
                </div>
              )}
            </Card>
            <Card title="显示顺序">
              <Space wrap>
                <InputNumber
                  aria-label="模板显示顺序"
                  min={0}
                  max={1000}
                  value={sort}
                  disabled={busy}
                  onChange={(v) => setSort(v ?? 0)}
                />
                <Button
                  disabled={busy}
                  onClick={() =>
                    void action(
                      () =>
                        api('/admin/visual-factory/templates/' + current.id, 'PATCH', {
                          revision: current.revision,
                          enabled: current.enabled,
                          sort,
                        }),
                      '显示顺序已保存',
                    )
                  }
                >
                  保存排序
                </Button>
              </Space>
            </Card>
            <Card title="已发布版本">
              <Select
                aria-label="查看模板历史版本"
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
    </>
  );
}
