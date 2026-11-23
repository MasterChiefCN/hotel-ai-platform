'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import {
  redemptionStatusLabels,
  type PromotionList,
  type PromotionProduct,
  type PromotionRedemption,
} from '../../../../../packages/contracts/src/promotion';
import { ErrorNotice, Skeleton } from '../../ui';

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

function useList<T>(url: string) {
  const [list, setList] = useState<PromotionList<T>>();
  const [page, setPage] = useState(1);
  const [revision, reload] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api<PromotionList<T>>(url + '?page=' + page)
      .then((result) => {
        if (active) setList(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, revision, url]);

  function load(nextPage: number) {
    setLoading(true);
    setError('');
    if (nextPage !== page) setPage(nextPage);
    else reload((value) => value + 1);
  }
  return { list, page, error, loading, load };
}

function ListPages({
  page,
  total,
  loading,
  load,
}: {
  page: number;
  total: number;
  loading: boolean;
  load: (page: number) => void;
}) {
  if (total <= 20) return null;
  return (
    <nav className="promo-pages" aria-label="兑换分页">
      <button type="button" disabled={loading || page === 1} onClick={() => load(page - 1)}>
        上一页
      </button>
      <span>
        {page} / {Math.ceil(total / 20)}
      </span>
      <button type="button" disabled={loading || page * 20 >= total} onClick={() => load(page + 1)}>
        下一页
      </button>
    </nav>
  );
}

export function PromotionMall({
  balance,
  onRedeemed,
}: {
  balance: string;
  onRedeemed: () => void;
}) {
  const { list, page, error, loading, load } = useList<PromotionProduct>(
    '/promotion/mall/products',
  );
  const [selected, setSelected] = useState<PromotionProduct>();
  const [account, setAccount] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const request = useRef<{ fingerprint: string; id: string }>(null);
  const accountInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selected) accountInput.current?.focus();
  }, [selected]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !selected) return;
    inFlight.current = true;
    setBusy(true);
    setFormError('');
    const alipayAccount = account.trim();
    const fingerprint = JSON.stringify([selected.id, selected.revision, alipayAccount]);
    if (request.current?.fingerprint !== fingerprint) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      request.current = { fingerprint, id };
    }
    try {
      await api<PromotionRedemption>('/promotion/mall/redemptions', 'POST', {
        alipayAccount,
        productId: selected.id,
        productRevision: selected.revision,
        requestId: request.current.id,
      });
      request.current = null;
      onRedeemed();
    } catch (cause) {
      setFormError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) load(page);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="promo-card" aria-labelledby="promo-mall-title" aria-busy={loading}>
      <div className="promo-card-head">
        <h2 id="promo-mall-title">积分商城</h2>
        <p>推广积分余额 {balance}，现金奖励通过支付宝发放。</p>
      </div>
      {error && <ErrorNotice message={error} retry={() => load(page)} />}
      {loading && !list && <Skeleton />}
      {list?.items.length === 0 && <p className="promo-empty">暂无上架商品</p>}
      {list && (
        <>
          <ul className="promo-products">
            {list.items.map((product) => {
              const canRedeem =
                !balance.startsWith('-') &&
                parseCredits(balance) >= parseCredits(product.pointCost);
              return (
                <li key={product.id}>
                  <Image
                    className="promo-product-image"
                    src={
                      '/api/v1/promotion/mall/products/' +
                      product.id +
                      '/image?v=' +
                      product.revision
                    }
                    alt=""
                    width={480}
                    height={360}
                    unoptimized
                  />
                  <div className="promo-product-body">
                    <h3>{product.name}</h3>
                    <strong>¥{product.cashAmount}</strong>
                    <span>{product.pointCost} 推广积分</span>
                    <button
                      type="button"
                      className="promo-primary"
                      disabled={!canRedeem || busy}
                      onClick={() => {
                        setSelected(product);
                        setFormError('');
                      }}
                    >
                      {canRedeem ? '兑换' : '积分不足'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <ListPages page={page} total={list.total} loading={loading} load={load} />
        </>
      )}
      {selected && (
        <form className="promo-redeem-form" onSubmit={(event) => void submit(event)}>
          <h3>兑换 {selected.name}</h3>
          <p>
            提交后扣除 {selected.pointCost} 推广积分。审核通过后发放 ¥{selected.cashAmount}。
          </p>
          <label htmlFor="promotion-alipay-account">支付宝收款账号</label>
          <input
            id="promotion-alipay-account"
            ref={accountInput}
            value={account}
            onChange={(event) => setAccount(event.target.value)}
            autoComplete="off"
            enterKeyHint="done"
            spellCheck={false}
            disabled={busy}
            required
            minLength={3}
            maxLength={128}
          />
          <p>请核对收款账号。提交后账号随兑换单保存。</p>
          {formError && <ErrorNotice message={formError} />}
          <div className="promo-actions">
            <button className="promo-primary" type="submit" disabled={busy}>
              {busy ? '提交中…' : '提交兑换'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSelected(undefined);
                setAccount('');
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function PromotionRedemptionHistory() {
  const { list, page, error, loading, load } = useList<PromotionRedemption>(
    '/promotion/mall/redemptions',
  );
  return (
    <section className="promo-card" aria-labelledby="promo-history-title" aria-busy={loading}>
      <div className="promo-card-head">
        <h2 id="promo-history-title">我的兑换</h2>
        <button type="button" onClick={() => load(page)} disabled={loading}>
          刷新进度
        </button>
      </div>
      {error && <ErrorNotice message={error} retry={() => load(page)} />}
      {loading && !list && <Skeleton />}
      {list?.items.length === 0 && <p className="promo-empty">暂无兑换记录</p>}
      {list && (
        <>
          <ul className="promo-entries">
            {list.items.map((item) => (
              <li key={item.id}>
                <div>
                  <b>{item.productName}</b>
                  <span>
                    ¥{item.cashAmount} · {item.pointCost} 推广积分
                  </span>
                  <span>支付宝 {item.maskedAccount}</span>
                  <time dateTime={item.createdAt}>
                    申请于 {dateTime.format(new Date(item.createdAt))}
                  </time>
                  {item.paidAt && (
                    <time dateTime={item.paidAt}>
                      打款于 {dateTime.format(new Date(item.paidAt))}
                    </time>
                  )}
                  {item.reason && <span>{item.reason} · 已退回积分</span>}
                </div>
                <strong className={item.status === 'PAID' ? 'promo-credit' : undefined}>
                  {redemptionStatusLabels[item.status]}
                </strong>
              </li>
            ))}
          </ul>
          <ListPages page={page} total={list.total} loading={loading} load={load} />
        </>
      )}
    </section>
  );
}
