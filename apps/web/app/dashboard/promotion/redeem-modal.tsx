'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import { availablePlanFeatureLabels } from '../../../../../packages/contracts/src/billing';
import {
  creditsString,
  parseCredits,
  parseCreditTotal,
} from '../../../../../packages/contracts/src/credits';
import type {
  PromotionProduct,
  PromotionRedemption,
  SubscriptionRedemptionQuote,
} from '../../../../../packages/contracts/src/promotion';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import Modal from '../../modal';
import { ErrorNotice } from '../../ui';
import { compactDate } from './format';

export function RedeemModal({
  product,
  balance,
  onClose,
  onRedeemed,
  onProductConflict,
}: {
  product: PromotionProduct;
  balance: string;
  onClose: () => void;
  onRedeemed: (redemption: PromotionRedemption) => void;
  onProductConflict: () => void;
}) {
  const [account, setAccount] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<SubscriptionRedemptionQuote>();
  const [quoteError, setQuoteError] = useState('');
  const [quoteRevision, reloadQuote] = useState(0);
  const [staleCash, setStaleCash] = useState(false);
  const inFlight = useRef(false);
  const request = useRef<{ fingerprint: string; id: string }>(null);
  const accountInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    accountInput.current?.focus();
  }, [product.id]);
  useEffect(() => {
    if (product.kind !== 'SUBSCRIPTION') return;
    let active = true;
    void api<SubscriptionRedemptionQuote>(
      '/promotion/mall/products/' + product.id + '/subscription',
    )
      .then((result) => {
        if (!active) return;
        if (result.blockedReason === null && result.productRevision !== product.revision)
          setQuoteError('商品已更新，请返回商城重新选择');
        else setQuote(result);
      })
      .catch((cause: unknown) => {
        if (active) setQuoteError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [product.id, product.kind, product.revision, quoteRevision]);

  const remainingUnits = parseCreditTotal(balance) - parseCredits(product.pointCost);
  const afterBalance = creditsString(remainingUnits);
  const subscription = product.kind === 'SUBSCRIPTION';
  const availableQuote = quote?.blockedReason === null ? quote : null;
  const featureLabels = availableQuote?.features
    ? availablePlanFeatureLabels(availableQuote.features)
    : [];
  const canSubmit =
    !busy && remainingUnits >= 0n && (subscription ? Boolean(availableQuote) : !staleCash);

  function refreshQuote() {
    setQuote(undefined);
    setQuoteError('');
    reloadQuote((value) => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || inFlight.current) return;
    const details =
      subscription && availableQuote
        ? {
            planRevision: availableQuote.planRevision,
            currentPeriodId: availableQuote.currentPeriodId,
            scheduledStart: availableQuote.timing === 'NEXT' ? availableQuote.startsAt : null,
          }
        : { alipayAccount: account.trim() };
    inFlight.current = true;
    setBusy(true);
    setFormError('');
    const fingerprint = JSON.stringify([product.id, product.revision, details]);
    if (request.current?.fingerprint !== fingerprint) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      request.current = { fingerprint, id };
    }
    try {
      const redeemed = await api<PromotionRedemption>('/promotion/mall/redemptions', 'POST', {
        ...details,
        productId: product.id,
        productRevision: product.revision,
        requestId: request.current.id,
      });
      request.current = null;
      setAccount('');
      onRedeemed(redeemed);
    } catch (cause) {
      setFormError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        onProductConflict();
        if (subscription) refreshQuote();
        else setStaleCash(true);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={`兑换 ${product.name}`} busy={busy} className="pr-redeem-modal" onClose={onClose}>
      <span className="pr-modal-eyebrow">
        积分商城 · {subscription ? '订阅兑换确认' : '现金兑换确认'}
      </span>
      <h2>兑换 {product.name}</h2>
      {product.kind === 'CASH' && (
        <p className="muted">
          提交后立即扣除 {product.pointCost} 推广积分。审核通过后由管理员通过支付宝发放 ¥
          {product.cashAmount}。
        </p>
      )}

      <div className="pr-balance-preview">
        <div>
          <span>当前余额</span>
          <strong className="pr-num">{balance}</strong>
        </div>
        <div>
          <span>本次扣除</span>
          <strong className="pr-num is-debit">-{product.pointCost}</strong>
        </div>
        <div>
          <span>兑换后余额</span>
          <strong className="pr-num is-credit">{afterBalance}</strong>
        </div>
      </div>

      {product.kind === 'CASH' && (
        <div className="pr-redeem-steps" aria-label="兑现流程说明">
          <span>① 提交扣分</span>
          <span aria-hidden="true">→</span>
          <span>② 管理员审核</span>
          <span aria-hidden="true">→</span>
          <span>③ 支付宝打款 ¥{product.cashAmount}</span>
        </div>
      )}

      <form className="pr-redeem-form" onSubmit={(event) => void submit(event)}>
        {subscription ? (
          <>
            {!quote && !quoteError && <p role="status">正在读取你的订阅排期…</p>}
            {quoteError && <ErrorNotice message={quoteError} retry={refreshQuote} />}
            {quote?.blockedReason && (
              <ErrorNotice message={quote.blockedReason} retry={refreshQuote} />
            )}
            {availableQuote && (
              <div className="pr-subscription-quote">
                <strong>{availableQuote.planName} · 30 天</strong>
                <p>
                  套餐积分 {availableQuote.periodCredits} · 素材库容量{' '}
                  {storageSize(availableQuote.materialQuotaBytes)}
                </p>
                {featureLabels.length > 0 && <p>{featureLabels.join(' · ')}</p>}
                {availableQuote.timing === 'NEXT' ? (
                  <p>
                    下一期生效（北京时间） {compactDate(availableQuote.startsAt)} 至{' '}
                    {compactDate(availableQuote.endsAt)}
                  </p>
                ) : (
                  <p>兑换成功后立即生效。</p>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <label htmlFor="promotion-alipay-account">支付宝收款账号</label>
            <input
              id="promotion-alipay-account"
              ref={accountInput}
              value={account}
              onChange={(event) => setAccount(event.target.value)}
              placeholder="请输入支付宝手机号或邮箱账号"
              autoComplete="off"
              enterKeyHint="done"
              spellCheck={false}
              disabled={busy}
              required
              minLength={3}
              maxLength={128}
            />
            <p className="pr-redeem-hint">
              请核对收款账号。提交后账号加密随兑换单保存；若审核拒绝或关闭将原路退回全部积分。
            </p>
          </>
        )}
        {formError && <ErrorNotice message={formError} />}
        <div className="pr-modal-actions">
          <button type="button" className="pr-outline-btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="pr-primary-btn" type="submit" disabled={!canSubmit}>
            {busy ? '提交中…' : subscription ? '确认兑换' : '提交兑换'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
