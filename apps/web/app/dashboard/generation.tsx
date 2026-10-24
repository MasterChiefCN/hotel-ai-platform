'use client';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import { streamGeneration } from '../../../../packages/client/src/generation';
import {
  generationStatus,
  type GenerationModel,
  type GenerationView,
  type AssetDownloadView,
} from '../../../../packages/contracts/src/generation';
import { ErrorNotice, PageHeading, Skeleton, date } from '../ui';
import { useDashboard } from './shell';
import ReferencePicker from './reference-picker';
import type { SelectedReference } from '../../../../packages/client/src/references';
type Quote = { priceVersionId: string; maxCredits: string };
export default function Generation({ image = false }: { image?: boolean }) {
  const { summary, refresh } = useDashboard();
  const [models, setModels] = useState<GenerationModel[]>();
  const [modelId, setModelId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [maxOutputTokens, setMaxOutput] = useState(1024);
  const [option, setOption] = useState('');
  const [quote, setQuote] = useState<Quote>();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<GenerationView>();
  const [partial, setPartial] = useState('');
  const [download, setDownload] = useState('');
  const [publicDownload, setPublicDownload] = useState(false);
  const [history, setHistory] = useState<{ items: GenerationView[]; total: number }>({
    items: [],
    total: 0,
  });
  const [page, setPage] = useState(1);
  const key = useRef('');
  const active = useRef(true);
  const model = models?.find((m) => m.id === modelId);
  const options =
    model?.rates.kind === 'image-generation'
      ? model.rates.images.filter((o) => !references.length || o.editCredits !== undefined)
      : [];
  const chosen = options.find((o) => `${o.size}:${o.quality}` === option) ?? options[0];
  const input = {
    modelId,
    prompt,
    maxOutputTokens,
    size: chosen?.size ?? '1024x1024',
    quality: chosen?.quality ?? 'low',
    referenceIds: references.map((ref) => ref.id),
  };
  function invalidate() {
    setQuote(undefined);
    setAccepted(false);
    key.current = '';
  }
  async function loadHistory(p = page) {
    const result = await api<{ items: GenerationView[]; total: number }>(`/generations?page=${p}`);
    if (active.current) setHistory(result);
  }
  useEffect(() => {
    active.current = true;
    api<GenerationModel[]>('/generations/models')
      .then((items) => {
        if (!active.current) return;
        const filtered = items.filter((m) => m.kind === (image ? 'image-generation' : 'text'));
        setModels(filtered);
        setModelId(filtered[0]?.id ?? '');
      })
      .catch((e) => setError(messageOf(e)));
    return () => {
      active.current = false;
    };
  }, [image]);
  useEffect(() => {
    void loadHistory(page).catch((e) => setError(messageOf(e)));
  }, [page]); // 查询本人历史，翻页不会重新生成。
  useEffect(() => {
    if (!current || !['PENDING', 'RUNNING'].includes(current.status)) return;
    const timer = setInterval(() => {
      void api<GenerationView>(`/generations/${current.id}`)
        .then((result) => {
          if (!active.current) return;
          setCurrent(result);
          if (!['PENDING', 'RUNNING'].includes(result.status)) {
            void refresh();
            void loadHistory().catch((e) => setError(messageOf(e)));
          }
        })
        .catch((e) => setError(messageOf(e)));
    }, 2500);
    return () => clearInterval(timer);
  }, [current?.id, current?.status]);
  async function estimate() {
    setBusy(true);
    setError('');
    setQuote(undefined);
    try {
      const q = await api<Quote>('/generations/quote', 'POST', input);
      setQuote(q);
      key.current = crypto.randomUUID();
      setAccepted(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function follow(result: GenerationView) {
    setCurrent(result);
    setDownload('');
    setPartial('');
    if (result.kind === 'text' && result.status === 'PENDING') {
      const final = await streamGeneration(result.id, (text) => {
        if (active.current) setPartial((value) => value + text);
      });
      if (active.current) setCurrent(final);
    }
    await refresh();
    await loadHistory();
  }
  async function submit() {
    if (!quote || !accepted) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<GenerationView>('/generations', 'POST', {
        ...input,
        ...quote,
        idempotencyKey: key.current,
      });
      await follow(result);
    } catch (e) {
      setError(`${messageOf(e)} 重试提交会沿用原请求标识；也可在历史记录中查询结果。`);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function open(item: GenerationView) {
    setBusy(true);
    setError('');
    try {
      await follow(await api<GenerationView>(`/generations/${item.id}`));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function getDownload(id: string, reference = false) {
    try {
      const result = await api<AssetDownloadView>(
        `/generations/${reference ? 'references' : 'assets'}/${id}/download`,
      );
      setDownload(result.url);
      setPublicDownload(result.expiresIn === null);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <section className="generation-page">
      <PageHeading
        title={image ? '视图工厂' : '运营策划'}
        description={image ? '描述画面，生成属于你的图片素材。' : '写下需求，开始一次文本创作。'}
      />
      {error && (
        <ErrorNotice
          message={error}
          retry={() => void loadHistory().catch((e) => setError(messageOf(e)))}
        />
      )}
      {!models ? (
        <Skeleton label="正在加载可用模型" />
      ) : !models.length ? (
        <div className="panel">
          <h2>暂无可用模型</h2>
          <p>请联系管理员配置并启用{image ? '图片' : '文本'}模型和积分价格。</p>
        </div>
      ) : (
        <div className="panel generation-form">
          <p>可用积分 {summary?.available ?? '…'} · 生成前冻结预算，完成后按实际用量结算。</p>
          {!summary?.subscription && <p className="muted">请先在“订阅与积分”开通本月套餐。</p>}
          <label>
            生成模型
            <select
              value={modelId}
              disabled={busy || uploading}
              onChange={(e) => {
                setModelId(e.target.value);
                setOption('');
                setReferences([]);
                invalidate();
              }}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            创作需求
            <textarea
              rows={6}
              maxLength={8000}
              value={prompt}
              disabled={busy || uploading}
              onChange={(e) => {
                setPrompt(e.target.value);
                invalidate();
              }}
              placeholder={
                image
                  ? '例如：清晨阳光下的酒店庭院，写实摄影风格'
                  : '例如：为城市商务酒店拟一份周末营销活动文案'
              }
            />
          </label>
          {model && model.maxReferenceImages > 0 && (
            <ReferencePicker
              value={references}
              maximum={model.maxReferenceImages}
              disabled={busy || uploading}
              onBusyChange={setUploading}
              onChange={(next) => {
                setReferences(next);
                setOption('');
                invalidate();
              }}
            />
          )}
          {references.length > 0 && !image && (
            <p className="muted">
              图片输入也会计入模型 Token 用量；预算按每张最多 {model?.imageTokenBudget} 输入 Token
              预留。
            </p>
          )}
          {references.length > 0 && image && !options.length && (
            <p role="alert">此模型尚未配置参考图生成价格，请选择其他模型或移除参考图。</p>
          )}
          {image ? (
            <label>
              图片规格
              <select
                value={chosen ? `${chosen.size}:${chosen.quality}` : ''}
                disabled={busy || uploading}
                onChange={(e) => {
                  setOption(e.target.value);
                  invalidate();
                }}
              >
                {options.map((o) => (
                  <option key={`${o.size}:${o.quality}`} value={`${o.size}:${o.quality}`}>
                    {o.size} · {o.quality} · {references.length ? o.editCredits : o.credits} 积分 /
                    张
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              最多输出 Token
              <input
                type="number"
                min={1}
                max={4096}
                value={maxOutputTokens}
                disabled={busy || uploading}
                onChange={(e) => {
                  setMaxOutput(Number(e.target.value));
                  invalidate();
                }}
              />
            </label>
          )}
          <button
            className="outline"
            disabled={busy || uploading || !prompt.trim() || (image && !chosen)}
            onClick={() => void estimate()}
          >
            计算预算
          </button>
          {quote && (
            <div className="generation-confirm">
              <p>
                本次最多冻结 <strong>{quote.maxCredits}</strong>{' '}
                积分。超时或用量不明时保留冻结，核对后结算。
              </p>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={accepted}
                  disabled={busy || uploading}
                  onChange={(e) => setAccepted(e.target.checked)}
                />
                我确认使用本人积分生成{image ? '一张图片' : '文本'}
              </label>
              <button
                disabled={busy || uploading || !accepted || !summary?.subscription}
                onClick={() => void submit()}
              >
                {busy ? '正在处理…' : '确认生成'}
              </button>
            </div>
          )}
        </div>
      )}
      {current && (
        <article className="panel generation-result" aria-label="生成结果">
          <h2>{generationStatus[current.status]}</h2>
          <small>请求 {current.id}</small>
          <p>
            预算 {current.reserved} 积分 · 已结算 {current.charged} 积分
          </p>
          {current.status === 'UNKNOWN' && (
            <p role="status">
              结果或用量需要核对，冻结额度保留。请联系管理员并提供请求编号；查询原请求不会再次扣费。
            </p>
          )}
          {current.errorCode && <p>状态代码：{current.errorCode}</p>}
          {(current.references ?? []).map((ref, index) => (
            <p key={ref.id}>
              参考图 {index + 1} · {ref.width} × {ref.height} ·{' '}
              {ref.available ? `保留至 ${date(ref.expiresAt)}` : '参考图已过期或删除'}{' '}
              {ref.available && (
                <button className="text-link" onClick={() => void getDownload(ref.id, true)}>
                  查看参考图
                </button>
              )}
            </p>
          ))}
          {(current.text || partial) && <pre>{current.text || partial}</pre>}
          {current.usage?.inputTokens && (
            <p>
              输入 {current.usage.inputTokens} / 缓存 {current.usage.cachedInputTokens} / 输出{' '}
              {current.usage.outputTokens} Token
            </p>
          )}
          {current.assets.map((a) => (
            <button key={a.id} className="outline" onClick={() => void getDownload(a.id)}>
              查看图片与下载
            </button>
          ))}
          {download && (
            <div className="generated-image">
              <img src={download} alt="本次生成的图片" referrerPolicy="no-referrer" />
              <a href={download} target="_blank" rel="noreferrer">
                {publicDownload ? '下载原图（CDN 加速）' : '下载原图（链接五分钟内有效）'}
              </a>
            </div>
          )}
          <button
            className="text-link"
            disabled={busy || uploading}
            onClick={() => void open(current)}
          >
            查询原请求
          </button>
        </article>
      )}
      <div className="panel generation-history">
        <h2>生成记录</h2>
        {!history.items.length && <p>暂无生成记录</p>}
        {history.items.map((item) => (
          <div className="generation-history-row" key={item.id}>
            <div>
              <strong>{item.modelName}</strong>
              <small>
                {date(item.createdAt)} · {generationStatus[item.status]} · {item.charged} 积分
              </small>
            </div>
            <button
              className="text-link"
              disabled={busy || uploading}
              onClick={() => void open(item)}
            >
              查看
            </button>
          </div>
        ))}
        <div className="pagination">
          <button
            className="outline"
            disabled={page <= 1 || busy}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span>第 {page} 页</span>
          <button
            className="outline"
            disabled={page * 10 >= history.total || busy}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </div>
      </div>
    </section>
  );
}
