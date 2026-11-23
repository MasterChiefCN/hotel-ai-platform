'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  creditsString,
  parseCredits,
  parseCreditTotal,
} from '../../../../../packages/contracts/src/credits';
import type {
  PromotionProduct,
  PromotionRedemption,
} from '../../../../../packages/contracts/src/promotion';
import Modal from '../../modal';
import { ErrorNotice } from '../../ui';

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
  onRedeemed: () => void;
  onProductConflict: () => void;
}) {
  const [account, setAccount] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const request = useRef<{ fingerprint: string; id: string }>(null);
  const accountInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    accountInput.current?.focus();
  }, [product.id]);

  const remainingUnits = parseCreditTotal(balance) - parseCredits(product.pointCost);
  const afterBalance = creditsString(remainingUnits);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFormError('');
    const alipayAccount = account.trim();
    const fingerprint = JSON.stringify([product.id, product.revision, alipayAccount]);
    if (request.current?.fingerprint !== fingerprint) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      request.current = { fingerprint, id };
    }
    try {
      await api<PromotionRedemption>('/promotion/mall/redemptions', 'POST', {
        alipayAccount,
        productId: product.id,
        productRevision: product.revision,
        requestId: request.current.id,
      });
      request.current = null;
      setAccount('');
      onRedeemed();
    } catch (cause) {
      setFormError(messageOf(cause));
      if (cause instanceof ApiError && cause.status === 409) onProductConflict();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={`兑换 ${product.name}`} busy={busy} className="pr-redeem-modal" onClose={onClose}>
      <span className="pr-modal-eyebrow">积分商城 · 现金兑换确认</span>
      <h2>兑换 {product.name}</h2>
      <p className="muted">
        提交后立即扣除 {product.pointCost} 推广积分。审核通过后由管理员通过支付宝发放 ¥
        {product.cashAmount}。
      </p>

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

      <div className="pr-redeem-steps" aria-label="兑现流程说明">
        <span>① 提交扣分</span>
        <span aria-hidden="true">→</span>
        <span>② 管理员审核</span>
        <span aria-hidden="true">→</span>
        <span>③ 支付宝打款 ¥{product.cashAmount}</span>
      </div>

      <form className="pr-redeem-form" onSubmit={(event) => void submit(event)}>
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
        {formError && <ErrorNotice message={formError} />}
        <div className="pr-modal-actions">
          <button type="button" className="pr-outline-btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="pr-primary-btn" type="submit" disabled={busy}>
            {busy ? '提交中…' : '提交兑换'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
