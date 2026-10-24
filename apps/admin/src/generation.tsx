import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Table,
  Tabs,
  Tag,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import { streamGeneration } from '../../../packages/client/src/generation';
import {
  generationStatus,
  type GenerationModel,
  type GenerationView,
  type AssetDownloadView,
} from '../../../packages/contracts/src/generation';
import { PageHeading } from './ui';
import ReferencePicker from './reference-picker';
import type { SelectedReference } from '../../../packages/client/src/references';
type Pending = {
  id: string;
  username: string;
  modelName: string;
  reserved: string;
  errorCode: string;
  upstreamRequestId: string | null;
};
type Values = {
  modelId: string;
  prompt: string;
  maxOutputTokens: number;
  specification?: string;
  currentPassword: string;
  acknowledgeCost: boolean;
};
type Proof = {
  actualCredits: string;
  reason: string;
  currentPassword: string;
  outcome: 'succeeded' | 'failed';
};
export default function Generation() {
  const [models, setModels] = useState<GenerationModel[]>([]);
  const [form] = Form.useForm<Values>();
  const modelId = Form.useWatch('modelId', form);
  const model = models.find((m) => m.id === modelId);
  const [quote, setQuote] = useState<{ priceVersionId: string; maxCredits: string }>();
  const [result, setResult] = useState<GenerationView>();
  const [partial, setPartial] = useState('');
  const [url, setUrl] = useState('');
  const [publicDownload, setPublicDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ items: Pending[]; total: number }>({
    items: [],
    total: 0,
  });
  const [page, setPage] = useState(1);
  const [reconciling, setReconciling] = useState<Pending>();
  const [proof] = Form.useForm<Proof>();
  const key = useRef('');
  async function reload(p = page) {
    setPending(await api(`/admin/generations/reconciliation?page=${p}`));
  }
  useEffect(() => {
    api<GenerationModel[]>('/generations/models')
      .then(setModels)
      .catch((e) => setError(messageOf(e)));
  }, []);
  useEffect(() => {
    void reload(page).catch((e) => setError(messageOf(e)));
  }, [page]);
  useEffect(() => {
    if (!result || !['PENDING', 'RUNNING'].includes(result.status)) return;
    const timer = setInterval(() => {
      void api<GenerationView>(`/generations/${result.id}`)
        .then(setResult)
        .catch((e) => setError(messageOf(e)));
    }, 2500);
    return () => clearInterval(timer);
  }, [result?.id, result?.status]);
  function input(v: Values) {
    const [size, quality] = (v.specification ?? '1024x1024:low').split(':');
    return {
      modelId: v.modelId,
      prompt: v.prompt,
      maxOutputTokens: v.maxOutputTokens ?? 1024,
      size,
      quality,
      referenceIds: references.map((ref) => ref.id),
    };
  }
  async function estimate() {
    setBusy(true);
    setError('');
    setQuote(undefined);
    try {
      const values = await form.validateFields([
        'modelId',
        'prompt',
        'maxOutputTokens',
        'specification',
      ]);
      setQuote(await api('/generations/quote', 'POST', input(values)));
      key.current = crypto.randomUUID();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function generate(v: Values) {
    if (!quote) return;
    setBusy(true);
    setError('');
    setPartial('');
    setUrl('');
    try {
      const r = await api<GenerationView>('/admin/generations', 'POST', {
        ...input(v),
        ...quote,
        idempotencyKey: key.current,
        currentPassword: v.currentPassword,
        acknowledgeCost: v.acknowledgeCost,
      });
      setResult(r);
      if (r.kind === 'text' && r.status === 'PENDING')
        setResult(await streamGeneration(r.id, (text) => setPartial((s) => s + text)));
      await reload();
    } catch (e) {
      setError(`${messageOf(e)} 重试提交沿用原请求，不会重复调用；也可查询原请求。`);
    } finally {
      setBusy(false);
      form.setFieldValue('currentPassword', '');
    }
  }
  async function reconcile(v: Proof) {
    if (!reconciling) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/generations/${reconciling.id}/reconcile`, 'POST', v);
      setReconciling(undefined);
      proof.resetFields();
      await reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading title="生成工作台" description="验证生成链路，查询和处理超时请求。" />
      {error && <Alert type="error" showIcon message={error} />}
      <Tabs
        items={[
          {
            key: 'test',
            label: '测试生成',
            children: (
              <>
                <Alert
                  type="info"
                  showIcon
                  message="测试使用当前管理员本人的月度套餐和积分，同时消耗渠道额度。请先为当前账号开通套餐。"
                />
                <Card>
                  <Form
                    form={form}
                    layout="vertical"
                    initialValues={{ maxOutputTokens: 1024, acknowledgeCost: false }}
                    onFinish={generate}
                    onValuesChange={(changed) => {
                      if ('modelId' in changed) {
                        setReferences([]);
                        form.setFieldValue('specification', undefined);
                      }
                      if (
                        Object.keys(changed).some(
                          (k) => !['currentPassword', 'acknowledgeCost'].includes(k),
                        )
                      )
                        setQuote(undefined);
                    }}
                  >
                    <Form.Item label="生成模型" name="modelId" rules={[{ required: true }]}>
                      <Select
                        disabled={busy || uploading}
                        options={models.map((m) => ({
                          value: m.id,
                          label: `${m.name} · ${m.kind === 'text' ? '文本' : '图片'}`,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item
                      label="创作需求"
                      name="prompt"
                      rules={[{ required: true, whitespace: true, max: 8000 }]}
                    >
                      <Input.TextArea rows={5} maxLength={8000} disabled={busy || uploading} />
                    </Form.Item>
                    {model && model.maxReferenceImages > 0 && (
                      <ReferencePicker
                        value={references}
                        maximum={model.maxReferenceImages}
                        disabled={busy || uploading}
                        onBusyChange={setUploading}
                        onChange={(next) => {
                          setReferences(next);
                          setQuote(undefined);
                        }}
                      />
                    )}
                    {model?.kind === 'image-generation' ? (
                      <Form.Item label="图片规格" name="specification" rules={[{ required: true }]}>
                        <Select
                          disabled={busy || uploading}
                          options={
                            model.rates.kind === 'image-generation'
                              ? model.rates.images
                                  .filter((o) => !references.length || o.editCredits !== undefined)
                                  .map((o) => ({
                                    value: `${o.size}:${o.quality}`,
                                    label: `${o.size} · ${o.quality} · ${references.length ? o.editCredits : o.credits} 积分`,
                                  }))
                              : []
                          }
                        />
                      </Form.Item>
                    ) : (
                      <Form.Item
                        label="最多输出 Token"
                        name="maxOutputTokens"
                        rules={[{ required: true }]}
                      >
                        <InputNumber min={1} max={4096} disabled={busy || uploading} />
                      </Form.Item>
                    )}
                    <Button onClick={() => void estimate()} disabled={busy || uploading || !model}>
                      计算预算
                    </Button>
                    {quote && (
                      <>
                        <p>本次最多冻结 {quote.maxCredits} 积分；未知用量保留冻结，核对后结算。</p>
                        <Form.Item
                          name="acknowledgeCost"
                          valuePropName="checked"
                          rules={[
                            {
                              validator: (_, value) =>
                                value
                                  ? Promise.resolve()
                                  : Promise.reject(new Error('请确认费用归属')),
                            },
                          ]}
                        >
                          <Checkbox disabled={busy || uploading}>
                            我确认使用本人积分和渠道额度进行测试
                          </Checkbox>
                        </Form.Item>
                        <Form.Item
                          label="当前管理员密码"
                          name="currentPassword"
                          rules={[{ required: true }]}
                        >
                          <Input.Password autoComplete="current-password" />
                        </Form.Item>
                        <Button
                          type="primary"
                          htmlType="submit"
                          loading={busy}
                          disabled={uploading}
                        >
                          确认生成
                        </Button>
                      </>
                    )}
                  </Form>
                </Card>
                {result && (
                  <Card title={generationStatus[result.status]}>
                    <p>请求 {result.id}</p>
                    <p>
                      冻结预算 {result.reserved} · 实际结算 {result.charged} 积分
                    </p>
                    {result.errorCode && <Alert type="warning" message={result.errorCode} />}
                    {(result.references ?? []).map((ref, index) => (
                      <p key={ref.id}>
                        参考图 {index + 1} · {ref.width} × {ref.height} ·{' '}
                        {ref.available
                          ? `保留至 ${new Date(ref.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
                          : '参考图已过期或删除'}
                      </p>
                    ))}
                    {(result.text || partial) && (
                      <pre className="workbench-result">{result.text || partial}</pre>
                    )}
                    {result.assets.map((a) => (
                      <Button
                        key={a.id}
                        onClick={() => {
                          void api<AssetDownloadView>(`/generations/assets/${a.id}/download`)
                            .then((r) => {
                              setUrl(r.url);
                              setPublicDownload(r.expiresIn === null);
                            })
                            .catch((e) => setError(messageOf(e)));
                        }}
                      >
                        查看图片与下载
                      </Button>
                    ))}
                    {url && (
                      <div className="workbench-image">
                        <img src={url} alt="生成图片" referrerPolicy="no-referrer" />
                        <a href={url} target="_blank" rel="noreferrer">
                          {publicDownload ? '下载原图（CDN 加速）' : '下载原图（五分钟内有效）'}
                        </a>
                      </div>
                    )}
                    <Button
                      disabled={busy || uploading}
                      onClick={() => {
                        void api<GenerationView>(`/generations/${result.id}`)
                          .then(setResult)
                          .catch((e) => setError(messageOf(e)));
                      }}
                    >
                      查询原请求
                    </Button>
                  </Card>
                )}
              </>
            ),
          },
          {
            key: 'reconcile',
            label: '超时核对',
            children: (
              <>
                <Alert
                  type="warning"
                  message="先向上游核对实际消费。不得因超时直接释放或再次调用；只登记已核实的积分，不能超过冻结预算。"
                />
                <Button onClick={() => void reload().catch((e) => setError(messageOf(e)))}>
                  刷新待核对请求
                </Button>
                <Table
                  rowKey="id"
                  dataSource={pending.items}
                  scroll={{ x: 850 }}
                  pagination={{
                    current: page,
                    total: pending.total,
                    pageSize: 20,
                    showSizeChanger: false,
                    onChange: setPage,
                  }}
                  columns={[
                    { title: '用户', dataIndex: 'username' },
                    { title: '模型', dataIndex: 'modelName' },
                    {
                      title: '请求 / 上游编号',
                      render: (_, r: Pending) => (
                        <>
                          <div>{r.id}</div>
                          <small>{r.upstreamRequestId ?? '未取得上游编号'}</small>
                        </>
                      ),
                    },
                    { title: '冻结积分', dataIndex: 'reserved' },
                    { title: '原因', dataIndex: 'errorCode', render: (code) => <Tag>{code}</Tag> },
                    {
                      title: '操作',
                      render: (_, r: Pending) => (
                        <Button
                          onClick={() => {
                            setReconciling(r);
                            proof.resetFields();
                          }}
                        >
                          登记核对结果
                        </Button>
                      ),
                    },
                  ]}
                />
              </>
            ),
          },
        ]}
      />
      <Modal
        title="登记核对结果"
        open={Boolean(reconciling)}
        onCancel={() => setReconciling(undefined)}
        footer={null}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon message={error} />}
        <p>
          请求 {reconciling?.id}，最多结算 {reconciling?.reserved} 积分。0 仅用于已确认无消费。
        </p>
        <Form
          form={proof}
          layout="vertical"
          onFinish={reconcile}
          initialValues={{ outcome: 'failed' }}
        >
          <Form.Item label="核实后的生成结果" name="outcome" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'failed', label: '生成失败或结果不可用' },
                { value: 'succeeded', label: '已核实生成完成且结果可用' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="已核实消费积分"
            name="actualCredits"
            rules={[{ required: true, pattern: /^(0|[1-9][0-9]{0,18})$/ }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            label="核对依据和备注"
            name="reason"
            rules={[{ required: true, min: 5, max: 500 }]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item label="当前管理员密码" name="currentPassword" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>
            确认结算并释放剩余冻结
          </Button>
        </Form>
      </Modal>
    </>
  );
}
