import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Switch, Tag, Modal } from 'antd';
import { api, getCsrfToken, messageOf } from '../../../packages/client/src';
import {
  visualCategoryName,
  visualDisplayConfig,
  visualCoverSlots,
  visualPlatformScenes,
  retiredVisualTemplateKeys,
  type AdminVisualTemplate,
  type VisualConfig,
  type VisualCoverSlot,
  type VisualScene,
} from '../../../packages/contracts/src/visual-factory';
import type { GenerationModel } from '../../../packages/contracts/src/generation';
import { PageHeading } from './ui';
type Values = Omit<VisualConfig, 'styles'> & { stylesText: string };
/** 前台墙上的名字永远来自生效版本，而不是版本号最大的那一版。 */
const liveVersion = (t: AdminVisualTemplate) =>
  t.versions.find((v) => v.id === t.currentVersionId) ?? null;
/** 编辑框读取草稿，列表与排序始终读取生效配置。 */
const editingConfig = (t: AdminVisualTemplate) =>
  t.draft ?? liveVersion(t)?.config ?? t.versions[0]?.config ?? null;
const displayConfig = visualDisplayConfig;
export default function VisualFactoryAdmin({ embedded = false }: { embedded?: boolean }) {
  const [templates, setTemplates] = useState<AdminVisualTemplate[]>([]),
    [models, setModels] = useState<GenerationModel[]>([]);
  const [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [preview, setPreview] = useState('');
  const [viewVersion, setViewVersion] = useState(''),
    [form] = Form.useForm<Values>();
  const serial = useRef(0);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [newCovers, setNewCovers] = useState<Partial<Record<VisualCoverSlot, File>>>({});
  const [createForm] = Form.useForm<{
    scene: VisualScene;
    name: string;
    category?: string;
    description: string;
    prompt: string;
  }>();
  const current = templates.find((t) => t.id === selected);
  const formConfig = current ? JSON.stringify(editingConfig(current)) : '';
  const groups = visualPlatformScenes
      .map((s) => {
        const rows = templates.filter((t) => t.scene === s.id),
          clusters: { name: string; items: AdminVisualTemplate[] }[] = [];
        for (const t of rows) {
          const name = visualCategoryName(t.scene, displayConfig(t)?.category),
            hit = clusters.find((c) => c.name === name);
          if (hit) hit.items.push(t);
          else clusters.push({ name, items: [t] });
        }
        return {
          id: s.id,
          name: s.name,
          count: rows.length,
          enabled: rows.filter((t) => t.enabled).length,
          // 草稿也保留服务端的排序，确保上下移动的相邻项与后端校验一致。
          clusters,
        };
      })
      .filter((g) => g.clusters.length),
    cluster = groups.flatMap((g) => g.clusters).find((c) => c.items.some((t) => t.id === selected)),
    siblings = cluster?.items ?? [],
    position = siblings.findIndex((t) => t.id === selected),
    above = position > 0 ? siblings[position - 1] : undefined,
    below = position >= 0 ? siblings[position + 1] : undefined;
  const activeGroup = groups.find((g) => g.id === current?.scene) ?? groups[0];
  const activeCluster = cluster ?? activeGroup?.clusters[0];
  const query = search.trim().toLocaleLowerCase();
  const matchesSearch = (t: AdminVisualTemplate) => {
    const c = displayConfig(t);
    return !query || `${c?.name ?? ''} ${c?.description ?? ''}`.toLocaleLowerCase().includes(query);
  };
  function selectCard(id: string) {
    setSelected(id);
    setNotice('');
    setError('');
  }
  async function move(dir: -1 | 1) {
    const target = dir === -1 ? above : below;
    if (!current || !target) return;
    await action(
      () =>
        api<AdminVisualTemplate[]>(
          '/admin/visual-factory/templates/' + current.id + '/reorder',
          'POST',
          {
            revision: current.revision,
            targetId: target.id,
            targetRevision: target.revision,
          },
        ),
      dir === -1 ? '已上移' : '已下移',
    );
  }

  async function load() {
    const token = ++serial.current;
    try {
      const [t, m] = await Promise.all([
        api<AdminVisualTemplate[]>('/admin/visual-factory/templates'),
        api<GenerationModel[]>('/generations/models'),
      ]);
      if (token === serial.current) {
        const visible = t.filter(
          (row) => row.scene !== 'free' && !retiredVisualTemplateKeys.includes(row.key),
        );
        setTemplates(visible);
        setModels(m.filter((m) => m.kind === 'image-generation'));
        setSelected((id) =>
          visible.some((t) => t.id === id)
            ? id
            : (visible.find((t) => t.scene === 'room')?.id ?? visible[0]?.id ?? ''),
        );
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
    if (!formConfig) return;
    const c = JSON.parse(formConfig) as VisualConfig | null;
    // setFieldsValue 只覆盖它带过来的字段，所以切卡时必须先清空，
    // 否则上一张的板块会留在框里，被当成这张卡的内容存进草稿。
    form.resetFields();
    if (c) form.setFieldsValue({ ...c, stylesText: c.styles.join('\n') });
    setPreview('');
    setViewVersion('');
  }, [selected, formConfig, form]);
  async function config(): Promise<VisualConfig> {
    const { stylesText, ...v } = await form.validateFields();
    return {
      ...v,
      category: v.category?.trim() || undefined,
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
      setTemplates(
        (await fn()).filter(
          (row) => row.scene !== 'free' && !retiredVisualTemplateKeys.includes(row.key),
        ),
      );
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
  async function sendCover(
    head: AdminVisualTemplate,
    slot: VisualCoverSlot,
    file: File,
  ): Promise<AdminVisualTemplate[]> {
    const token = await getCsrfToken();
    return new Promise<AdminVisualTemplate[]>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/admin/visual-factory/templates/' + head.id + '/covers/' + slot);
      xhr.timeout = 60000;
      xhr.setRequestHeader('x-csrf-token', token);
      xhr.onerror = xhr.ontimeout = () => reject(new Error('卡面图上传中断，请重试'));
      xhr.onload = () => {
        let value: unknown;
        try {
          value = JSON.parse(xhr.responseText);
        } catch {
          value = undefined;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(value as AdminVisualTemplate[]);
          return;
        }
        reject(
          new Error(
            (value as { message?: string })?.message ??
              (xhr.status === 409 ? '这张卡刚被别人改过，请刷新页面后重试' : '卡面图上传失败'),
          ),
        );
      };
      const data = new FormData();
      data.append('revision', String(head.revision));
      data.append('file', file);
      xhr.send(data);
    });
  }
  async function uploadCover(slot: VisualCoverSlot, file: File) {
    if (!current) return;
    const head = current;
    await action(
      () => sendCover(head, slot, file),
      (slot === 'before' ? '修前' : '修后') + '图已更换，前台立刻生效',
    );
  }
  function resetCover(slot: VisualCoverSlot) {
    if (!current) return;
    void action(
      () =>
        api<AdminVisualTemplate[]>(
          '/admin/visual-factory/templates/' +
            current.id +
            '/covers/' +
            slot +
            '?revision=' +
            current.revision,
          'DELETE',
        ),
      '已换回内置示例图',
    );
  }
  async function createCard() {
    if (busy) return;
    let values: Awaited<ReturnType<typeof createForm.validateFields>>;
    try {
      values = await createForm.validateFields();
    } catch {
      return;
    }
    const before = newCovers.before,
      after = newCovers.after;
    if (!before || !after) {
      setError('请上传修前和修后两张示例图');
      return;
    }
    const id = crypto.randomUUID();
    await action(async () => {
      let rows = await api<AdminVisualTemplate[]>('/admin/visual-factory/templates', 'POST', {
        id,
        scene: values.scene,
        config: {
          name: values.name,
          description: values.description ?? '',
          prompt: values.prompt,
          category: values.category?.trim() || undefined,
          styles: ['自然通透'],
          defaultStyle: '自然通透',
          defaultModelId: null,
        },
      });
      setTemplates(rows);
      setSelected(id);
      setSearch('');
      setCreating(false);
      createForm.resetFields();
      for (const [slot, file] of [
        ['before', before],
        ['after', after],
      ] as const) {
        const head = rows.find((row) => row.id === id)!;
        rows = await sendCover(head, slot, file);
        setTemplates(rows);
      }
      setNewCovers({});
      return rows;
    }, '卡片草稿与两张示例图已保存，发布后启用');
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
      <Space style={{ marginBottom: 16 }}>
        <Button
          type="primary"
          disabled={busy}
          onClick={() => {
            createForm.resetFields();
            createForm.setFieldsValue({
              scene: activeGroup?.id ?? 'room',
              category: activeCluster?.name,
            });
            setNewCovers({});
            setError('');
            setCreating(true);
          }}
        >
          新建卡片
        </Button>
      </Space>
      <Modal
        title="新建动作卡片"
        open={creating}
        onCancel={() => {
          if (!busy) setCreating(false);
        }}
        onOk={() => void createCard()}
        okText="创建草稿"
        cancelText="取消"
        confirmLoading={busy}
        styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
      >
        <p className="settings-note">
          请填写卡片内容并上传修前、修后示例图。创建后可继续设置风格和模型，再发布启用。
        </p>
        {error && <Alert type="error" message={error} />}
        <Form
          name="visual-template-create"
          form={createForm}
          layout="vertical"
          initialValues={{ scene: 'room' }}
          disabled={busy}
        >
          <Form.Item name="scene" label="所属入口" rules={[{ required: true }]}>
            <Select options={visualPlatformScenes.map((s) => ({ value: s.id, label: s.name }))} />
          </Form.Item>
          <Form.Item name="category" label="板块" rules={[{ max: 20 }]}>
            <Input maxLength={20} placeholder="例如：客房、会议室" />
          </Form.Item>
          <Form.Item
            name="name"
            label="卡片名称"
            rules={[{ required: true, whitespace: true }, { max: 80 }]}
          >
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item name="description" label="预填描述" rules={[{ max: 200 }]}>
            <Input.TextArea rows={3} maxLength={200} />
          </Form.Item>
          <Form.Item
            name="prompt"
            label="卡片提示词"
            rules={[{ required: true, whitespace: true }, { max: 3000 }]}
          >
            <Input.TextArea rows={5} maxLength={3000} />
          </Form.Item>
          {visualCoverSlots.map((slot) => (
            <Form.Item
              key={slot}
              label={slot === 'before' ? '修前示例图' : '修后示例图'}
              required
              extra="静态 JPEG、PNG 或 WebP，最多 10 MiB；上传后按卡片比例裁切。"
            >
              <input
                type="file"
                aria-label={slot === 'before' ? '新卡片修前示例图' : '新卡片修后示例图'}
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  setNewCovers((old) => ({ ...old, [slot]: file }));
                }}
              />
            </Form.Item>
          ))}
        </Form>
      </Modal>
      <div className="visual-admin-layout">
        <Card className="visual-template-sidebar" title="卡片清单" loading={!templates.length}>
          <div className="visual-template-filters">
            <label>
              板块
              <Select
                aria-label="筛选板块"
                disabled={busy}
                value={activeGroup?.id}
                options={groups.map((g) => ({ value: g.id, label: `${g.name}（${g.count}）` }))}
                onChange={(id) => {
                  selectCard(groups.find((g) => g.id === id)?.clusters[0]?.items[0]?.id ?? '');
                  setSearch('');
                }}
              />
            </label>
            <label>
              分类
              <Select
                aria-label="筛选分类"
                disabled={busy}
                value={activeCluster?.name}
                options={activeGroup?.clusters.map((c) => ({
                  value: c.name,
                  label: `${c.name}（${c.items.length}）`,
                }))}
                onChange={(name) => {
                  selectCard(
                    activeGroup?.clusters.find((c) => c.name === name)?.items[0]?.id ?? '',
                  );
                  setSearch('');
                }}
              />
            </label>
            <Input.Search
              type="search"
              aria-label="搜索当前分类卡片"
              placeholder="搜索当前分类卡片"
              allowClear
              disabled={busy}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="visual-template-groups">
            {groups
              .filter((g) => g.id === activeGroup?.id)
              .map((g) => (
                <section key={g.name}>
                  <h3 className="visual-template-group">
                    {g.name}
                    <small>
                      启用 {g.enabled} / 共 {g.count}
                    </small>
                  </h3>
                  {g.clusters
                    .filter((c) => c.name === activeCluster?.name)
                    .map((c) => (
                      <div className="visual-template-cluster" key={c.name}>
                        <h4>
                          {c.name} · {c.items.filter(matchesSearch).length} 张
                        </h4>
                        <div className="visual-template-list">
                          {!c.items.some(matchesSearch) && (
                            <p className="settings-note" role="status">
                              当前分类没有匹配的卡片
                            </p>
                          )}
                          {c.items.filter(matchesSearch).map((t) => {
                            const v = liveVersion(t);
                            return (
                              <button
                                key={t.id}
                                disabled={busy}
                                className={
                                  'visual-template-item' +
                                  (selected === t.id ? ' selected' : '') +
                                  (t.enabled ? '' : ' off')
                                }
                                onClick={() => {
                                  selectCard(t.id);
                                }}
                              >
                                <span>
                                  <strong>{displayConfig(t)?.name ?? '未发布'}</strong>
                                  <small>
                                    {visualCategoryName(t.scene, displayConfig(t)?.category)}
                                    {v ? ' · v' + v.version : ''}
                                    {t.enabled ? '' : ' · 前台不显示'}
                                  </small>
                                </span>
                                <span className="visual-template-badges">
                                  <Tag color={t.enabled ? 'success' : 'default'}>
                                    {t.enabled ? '已启用' : '已停用'}
                                  </Tag>
                                  {t.draft && <Tag>有草稿</Tag>}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                </section>
              ))}
          </div>
        </Card>
        {current && (
          <div className="module-stack">
            <Card
              title={(liveVersion(current)?.config.name ?? '未发布') + ' · 模板配置'}
              extra={
                <Space>
                  <span>启用此卡片</span>
                  <Switch
                    aria-label="启用此卡片"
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
              <Form name="visual-template-edit" form={form} layout="vertical" disabled={busy}>
                <div className="form-grid">
                  <Form.Item name="name" label="卡片名称" rules={[{ required: true }, { max: 80 }]}>
                    <Input maxLength={80} />
                  </Form.Item>
                  <Form.Item
                    name="category"
                    label="板块"
                    extra="留空时按场景归组。"
                    rules={[{ max: 20 }]}
                  >
                    <Input maxLength={20} placeholder="如：客房、大厅、会议室、外立面" />
                  </Form.Item>
                </div>
                <Form.Item
                  name="description"
                  label="卡片描述"
                  extra="点这张卡片后自动填进用户的描述框。"
                  rules={[{ max: 200 }]}
                >
                  <Input maxLength={200} />
                </Form.Item>
                <Form.Item name="referenceMode" label="参考图使用方式">
                  <Select
                    allowClear
                    placeholder="以首张图片为基准"
                    options={[
                      { value: 'primary', label: '以首张图片为基准' },
                      { value: 'compose', label: '多张图片共同合成（首轮至少两张）' },
                    ]}
                  />
                </Form.Item>
                <Form.Item
                  name="prompt"
                  label="卡片提示词"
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
            <Card title="卡面图片">
              <p className="settings-note">
                卡片封面上的修前、修后两张图。换图马上在用户页面生效，不占用版本号，也不影响任何一张已生成的作品。
                上传的图会按卡片比例居中裁成 700×500；没上传的一边继续使用内置示例图。
              </p>
              <div className="visual-cover-grid">
                {visualCoverSlots.map((slot) => (
                  <div className="visual-cover-slot" key={slot}>
                    <h4>{slot === 'before' ? '修前' : '修后'}</h4>
                    <div className="visual-cover-frame">
                      {current.covers[slot] ? (
                        <img alt="" loading="lazy" src={current.covers[slot] ?? undefined} />
                      ) : (
                        <span>内置示例图</span>
                      )}
                    </div>
                    <Space wrap size={8}>
                      <input
                        aria-label={(slot === 'before' ? '上传修前' : '上传修后') + '卡面图'}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={busy}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) void uploadCover(slot, file);
                        }}
                      />
                      <Button
                        size="small"
                        disabled={busy || !current.covers[slot]}
                        onClick={() => resetCover(slot)}
                      >
                        换回内置示例图
                      </Button>
                    </Space>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="显示顺序">
              <p className="settings-note">
                「{cluster?.name}」里第 {position + 1} / {siblings.length} 张。
              </p>
              <Space wrap>
                <Button disabled={busy || !above} onClick={() => void move(-1)}>
                  上移
                </Button>
                <Button disabled={busy || !below} onClick={() => void move(1)}>
                  下移
                </Button>
              </Space>
            </Card>
            <Card title="已发布版本">
              <Select
                aria-label="查看模板历史版本"
                value={viewVersion || current.currentVersionId || current.versions[0]?.id}
                onChange={setViewVersion}
                options={current.versions.map((v) => ({
                  value: v.id,
                  label:
                    'v' +
                    v.version +
                    ' · ' +
                    new Date(v.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) +
                    (v.id === current.currentVersionId ? ' · 生效中' : ''),
                }))}
              />
              <pre className="visual-published-preview">
                {JSON.stringify(
                  (
                    current.versions.find((v) => v.id === viewVersion) ??
                    liveVersion(current) ??
                    current.versions[0]
                  )?.config,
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
