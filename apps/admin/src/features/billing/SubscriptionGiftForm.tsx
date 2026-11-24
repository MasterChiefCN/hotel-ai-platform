import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Spin } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type {
  AdminSubscriptionGiftView,
  SubscriptionGiftOptions,
} from '../../../../../packages/contracts/src/billing';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

export function SubscriptionGiftForm({
  userId,
  username,
  onClose,
  onApplied,
}: {
  userId: string;
  username: string;
  onClose: () => void;
  onApplied: () => void;
}) {
  const path = `/admin/billing/users/${userId}/gifts`;
  const [options, setOptions] = useState<SubscriptionGiftOptions>();
  const [selected, setSelected] = useState<string>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<{ payload: string; key: string } | null>(null);
  const plan =
    options?.blockedReason === null
      ? options.plans.find(({ planId }) => planId === selected)
      : undefined;

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<SubscriptionGiftOptions>(`${path}/options`)
      .then((value) => {
        if (!active) return;
        setOptions(value);
        if (value.blockedReason === null) {
          setSelected((prior) =>
            value.plans.some((item) => item.planId === prior)
              ? prior
              : value.plans.length === 1
                ? value.plans[0]?.planId
                : undefined,
          );
        }
      })
      .catch((cause) => {
        if (active) {
          setOptions(undefined);
          setError(messageOf(cause));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path, revision]);

  async function submit() {
    if (saving || loading || options?.blockedReason !== null || !plan || reason.trim().length < 2)
      return;
    setSaving(true);
    setError('');
    const body = {
      planId: plan.planId,
      planRevision: plan.planRevision,
      expectedCurrentPeriodId: options.currentPeriodId,
      reason: reason.trim(),
    };
    const payload = JSON.stringify(body);
    try {
      if (request.current?.payload !== payload) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        request.current = { payload, key };
      }
      const gift = await api<AdminSubscriptionGiftView>(path, 'POST', {
        ...body,
        idempotencyKey: request.current.key,
      });
      toast.success(gift.status === 'SCHEDULED' ? '赠送已排入下一期' : '订阅已赠送');
      onApplied();
    } catch (cause) {
      setError(messageOf(cause));
      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
        setOptions(undefined);
        setRevision((value) => value + 1);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title="赠送订阅"
      okText="赠送订阅"
      cancelText="取消"
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={saving}
      closable={!saving}
      keyboard={!saving}
      maskClosable={!saving}
      cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ disabled: loading || !plan || reason.trim().length < 2 }}
    >
      <p>
        接收账号：<strong>{username}</strong>
      </p>
      {error && <Alert type="error" showIcon message={error} />}
      {loading && <Spin />}
      {!loading && !options && (
        <Button
          onClick={() => {
            setError('');
            setRevision((value) => value + 1);
          }}
        >
          重新加载
        </Button>
      )}
      {!loading && options?.blockedReason && (
        <Alert type="warning" showIcon message={options.blockedReason} />
      )}
      {options?.blockedReason === null && (
        <Form layout="vertical" onFinish={() => void submit()}>
          <Form.Item label="赠送套餐" htmlFor="subscription-gift-plan" required>
            <Select
              id="subscription-gift-plan"
              disabled={saving || loading}
              value={selected}
              placeholder="选择上架套餐"
              options={options.plans.map(({ planId, planName }) => ({
                value: planId,
                label: planName,
              }))}
              onChange={setSelected}
            />
          </Form.Item>
          {plan && (
            <div className="panel-surface">
              <strong>
                {options.activation === 'NEXT_PERIOD' ? '当前期满后生效' : '提交成功后立即生效'}
              </strong>
              <p className="settings-note">
                {options.activation === 'NEXT_PERIOD' ? '生效' : '预计生效'}{' '}
                {formatBeijingTime(options.startsAt, false)}
                {' · 到期 '}
                {formatBeijingTime(options.endsAt, false)}（北京时间）
              </p>
              <p className="settings-note">发放 {plan.periodCredits} 积分，实收 ¥0。</p>
              {options.activation === 'REPLACE_TRIAL' && (
                <p className="settings-note">
                  正式套餐生效时，当前试用结束。剩余试用积分和已领取的签到积分仍按原日期到期。
                </p>
              )}
            </div>
          )}
          <Form.Item label="赠送原因（仅后台可见）" htmlFor="subscription-gift-reason" required>
            <Input.TextArea
              id="subscription-gift-reason"
              rows={3}
              maxLength={300}
              value={reason}
              disabled={saving}
              onChange={(event) => setReason(event.target.value)}
            />
          </Form.Item>
        </Form>
      )}
    </Modal>
  );
}
