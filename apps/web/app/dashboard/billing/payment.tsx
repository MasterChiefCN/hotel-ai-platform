'use client';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { yuan } from '../../../../../packages/contracts/src/billing';
import {
  paymentStatusLabel,
  type NativePaymentView,
} from '../../../../../packages/contracts/src/payments';
import Modal from '../../modal';
import { date, ErrorNotice, Skeleton } from '../../ui';

export default function NativePayment({
  orderId,
  onClose,
  onPaid,
}: {
  orderId: string;
  onClose(): void;
  onPaid(): Promise<void>;
}) {
  const [payment, setPayment] = useState<NativePaymentView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  useEffect(() => {
    let active = true;
    api<NativePaymentView>(`/billing/orders/${orderId}/wechat`, 'POST')
      .then((value) => {
        if (active) setPayment(value);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [orderId]);
  useEffect(() => {
    if (
      !payment ||
      ['SUCCESS', 'REFUND', 'CLOSED', 'REVOKED', 'PAYERROR'].includes(payment.paymentStatus ?? '')
    )
      return;
    let active = true;
    const timer = setInterval(() => {
      void api<NativePaymentView>(`/billing/orders/${orderId}/wechat`)
        .then((v) => {
          if (active) setPayment(v);
        })
        .catch((e) => {
          if (active) setError(messageOf(e));
        });
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orderId, payment?.paymentStatus]);
  useEffect(() => {
    if (payment?.fulfillment === 'FULFILLED' && !completed) {
      setCompleted(true);
      void onPaid().catch((e) => setError(messageOf(e)));
    }
  }, [payment?.fulfillment, completed, onPaid]);
  async function query() {
    setBusy(true);
    setError('');
    try {
      setPayment(await api<NativePaymentView>(`/billing/orders/${orderId}/wechat/query`, 'POST'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function retryCode() {
    setBusy(true);
    setError('');
    try {
      setPayment(await api<NativePaymentView>(`/billing/orders/${orderId}/wechat`, 'POST'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="微信扫码支付" onClose={onClose} busy={busy} className="native-payment-modal">
      <h2>微信扫码支付</h2>
      {error && <ErrorNotice message={error} retry={() => void query()} />}
      {!payment && !error && <Skeleton label="正在创建支付二维码" />}
      {payment && (
        <>
          <p className="native-payment-amount">¥{yuan(payment.amountMinor)}</p>
          <p role="status">
            {payment.orderStatus === 'REFUNDED'
              ? '已登记退款，套餐已撤销'
              : payment.paymentStatus === 'REFUND'
                ? '微信已退款，套餐权益待核对'
                : payment.fulfillment === 'REVIEW'
                  ? '已到账，套餐待核对'
                  : payment.fulfillment === 'FULFILLED'
                    ? '支付成功，套餐已开通'
                    : (paymentStatusLabel[payment.paymentStatus ?? ''] ?? '正在查询')}
          </p>
          {payment.qrDataUrl && (
            <div className="native-payment-code">
              <img src={payment.qrDataUrl} alt="微信支付二维码" width={280} height={280} />
              <p>请使用微信扫一扫完成付款</p>
            </div>
          )}
          {(payment.fulfillment === 'REVIEW' || payment.reviewReason) && (
            <p className="info-notice">
              付款及退款状态已记录，请联系管理员核对套餐权益，避免再次付款。
            </p>
          )}
          {payment.lastError && (
            <p className="info-notice">当前支付结果待确认，请查询原订单。{payment.lastError}</p>
          )}
          <p className="muted fine-print">
            订单：{payment.orderNo}
            <br />
            付款截止：{date(payment.expiresAt)}（北京时间）
          </p>
          {payment.fulfillment !== 'FULFILLED' && (
            <button className="full-width" disabled={busy} onClick={() => void query()}>
              {busy ? '正在查询…' : '我已付款，查询结果'}
            </button>
          )}
          {!payment.qrDataUrl &&
            ['UNKNOWN', 'NOTPAY', 'CREATING'].includes(payment.paymentStatus ?? '') &&
            payment.orderStatus === 'PENDING' && (
              <button className="text-button" disabled={busy} onClick={() => void retryCode()}>
                重试获取原订单付款码
              </button>
            )}
          <button className="text-button" onClick={onClose}>
            {payment.fulfillment === 'FULFILLED' ? '完成' : '稍后在订阅订单中继续'}
          </button>
        </>
      )}
    </Modal>
  );
}
