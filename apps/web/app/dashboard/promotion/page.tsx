'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  PromotionPoster,
  PromotionSummary,
} from '../../../../../packages/contracts/src/promotion';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { PromotionMall, PromotionRedemptionHistory } from './mall';
import './styles.css';

const labels = {
  GRANT: '奖励到账',
  REFUND: '退款冲正',
  ADJUST: '后台扣减',
  REDEEM: '商城兑换',
  REDEEM_BACK: '兑换退回',
};
const views = ['推广概览', '积分商城', '我的兑换'] as const;
const timestamp = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

export default function PromotionCenter() {
  const [summary, setSummary] = useState<PromotionSummary>();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [poster, setPoster] = useState<PromotionPoster>();
  const [rendering, setRendering] = useState(false);
  const [posterError, setPosterError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<(typeof views)[number]>('推广概览');
  const [submitted, setSubmitted] = useState(false);
  const link = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    api<PromotionSummary>(`/promotion?page=${page}`)
      .then((result) => {
        if (active) setSummary(result);
      })
      .catch((error: unknown) => {
        if (active) setLoadError(messageOf(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, revision]);

  function load(nextPage: number) {
    setLoadError('');
    setLoading(true);
    if (page === nextPage) setRevision((value) => value + 1);
    else setPage(nextPage);
  }

  async function generate() {
    setRendering(true);
    setPosterError('');
    setNotice('');
    try {
      setPoster(await api<PromotionPoster>('/promotion/poster', 'POST'));
    } catch (error) {
      setPosterError(messageOf(error));
    } finally {
      setRendering(false);
    }
  }

  async function copyLink() {
    if (!poster) return;
    try {
      await navigator.clipboard.writeText(poster.url);
      setNotice('推广链接已复制');
    } catch {
      link.current?.focus();
      link.current?.select();
      setNotice('已选中推广链接，可手动复制');
    }
  }

  return (
    <div className="promo-center">
      <header className="promo-heading">
        <h1>推广中心</h1>
        <p>分享专属海报。通过你的链接注册的新用户购买套餐后，你可以获得推广积分。</p>
      </header>
      <nav className="promo-nav" aria-label="推广中心导航">
        {views.map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={view === label}
            onClick={() => {
              setView(label);
              setSubmitted(false);
              load(page);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {loadError && <ErrorNotice message={loadError} retry={() => load(page)} />}
      {!summary && loading && <Skeleton />}
      {view === '积分商城' && summary && (
        <PromotionMall
          balance={summary.balance}
          onRedeemed={() => {
            setView('我的兑换');
            setSubmitted(true);
            load(1);
          }}
        />
      )}
      {view === '我的兑换' && (
        <>
          {submitted && (
            <p className="promo-submitted" role="status">
              兑换已提交，等待管理员审核。
            </p>
          )}
          <PromotionRedemptionHistory />
        </>
      )}
      {view === '推广概览' && summary && (
        <>
          <div className="promo-metrics">
            <section>
              <span>推广积分余额</span>
              <strong>{summary.balance}</strong>
              <small>已到账积分永久有效</small>
            </section>
            <section>
              <span>待到账积分</span>
              <strong>{summary.pending}</strong>
              <small>到期核对后到账</small>
            </section>
            <section>
              <span>直接推广</span>
              <strong>{summary.direct.registered}</strong>
              <small>已付费 {summary.direct.paid} 人</small>
            </section>
            <section>
              <span>间接推广</span>
              <strong>{summary.indirect.registered}</strong>
              <small>已付费 {summary.indirect.paid} 人</small>
            </section>
          </div>
          <div className="promo-workspace">
            <section className="promo-card promo-share" aria-labelledby="promo-share-title">
              <div className="promo-card-head">
                <h2 id="promo-share-title">专属推广海报</h2>
                <p>保存海报发给朋友，也可以直接分享注册链接。</p>
              </div>
              {!summary.enabled ? (
                <div className="promo-poster-placeholder">推广活动暂未开放</div>
              ) : poster ? (
                <>
                  <Image
                    className="promo-poster"
                    src={poster.png}
                    alt="含专属注册二维码的智宿AI推广海报"
                    width={720}
                    height={980}
                    unoptimized
                  />
                  <div className="promo-actions">
                    <a className="promo-primary" href={poster.png} download="智宿AI推广海报.png">
                      保存海报
                    </a>
                    <button type="button" onClick={() => void copyLink()}>
                      复制链接
                    </button>
                  </div>
                  <input
                    ref={link}
                    className="promo-share-link"
                    aria-label="推广链接"
                    readOnly
                    value={poster.url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  {notice && (
                    <p role="status" className="promo-notice">
                      {notice}
                    </p>
                  )}
                </>
              ) : (
                <div className="promo-poster-placeholder">
                  <Icon name="image" size={30} />
                  <button
                    className="promo-primary"
                    disabled={rendering}
                    onClick={() => void generate()}
                  >
                    {rendering ? '正在生成…' : '生成推广海报'}
                  </button>
                </div>
              )}
              {posterError && <ErrorNotice message={posterError} />}
            </section>
            <section
              className="promo-card"
              aria-labelledby="promo-records-title"
              aria-busy={loading}
            >
              <div className="promo-card-head">
                <h2 id="promo-records-title">积分明细</h2>
                <p>推广积分可在积分商城兑换现金奖励。</p>
              </div>
              {summary.entries.length === 0 ? (
                <p className="promo-empty">暂无推广积分记录</p>
              ) : (
                <ul className="promo-entries">
                  {summary.entries.map((entry) => (
                    <li key={entry.id}>
                      <div>
                        <b>
                          {labels[entry.kind]}
                          {entry.level ? ` · ${entry.level === 1 ? '直接推广' : '间接推广'}` : ''}
                        </b>
                        <span>{entry.reason}</span>
                        {entry.orderRef && <span>关联订单尾号 {entry.orderRef}</span>}
                        <time dateTime={entry.createdAt}>
                          {timestamp.format(new Date(entry.createdAt))}
                        </time>
                      </div>
                      <strong
                        className={entry.delta.startsWith('-') ? 'promo-debit' : 'promo-credit'}
                      >
                        {entry.delta.startsWith('-') ? entry.delta : `+${entry.delta}`}
                      </strong>
                    </li>
                  ))}
                </ul>
              )}
              {summary.total > 20 && (
                <nav className="promo-pages" aria-label="积分明细分页">
                  <button
                    type="button"
                    disabled={loading || page <= 1}
                    onClick={() => load(page - 1)}
                  >
                    上一页
                  </button>
                  <span>
                    {page} / {Math.ceil(summary.total / 20)}
                  </span>
                  <button
                    type="button"
                    disabled={loading || page * 20 >= summary.total}
                    onClick={() => load(page + 1)}
                  >
                    下一页
                  </button>
                </nav>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
