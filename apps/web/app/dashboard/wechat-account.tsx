'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type { WechatIdentityView } from '../../../../packages/contracts/src/social-login';
import { date, ErrorNotice } from '../ui';
import WechatIcon from '../wechat-icon';

export default function WechatAccount() {
  const [value, setValue] = useState<WechatIdentityView>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<WechatIdentityView>('/auth/identities/wechat')
      .then((result) => {
        if (active) {
          setValue(result);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <section className="panel settings-wechat-panel">
      <div className="settings-card-head">
        <h2>第三方账号</h2>
        {value && (
          <span className={`badge status-label ${value.linked ? 'green' : ''}`}>
            {value.linked ? '已关联' : '未关联'}
          </span>
        )}
      </div>
      {error && <ErrorNotice message={error} retry={() => setRevision((v) => v + 1)} />}
      {!value && !error && (
        <p className="muted fine-print" role="status">
          正在读取关联状态…
        </p>
      )}
      {value && (
        <div className="wechat-account-row">
          <span className="wechat-icon-box" aria-hidden="true">
            <WechatIcon />
          </span>
          <div className="wechat-account-info">
            <strong>微信</strong>
            <p className="muted fine-print">
              {value.linked
                ? `关联时间：${value.createdAt ? date(value.createdAt) : '—'}。`
                : value.available
                  ? '关联后可使用微信登录。'
                  : '平台尚未启用微信登录。'}
            </p>
          </div>
          {!value.linked && value.available && (
            <Link className="button outline small-button" href="/login/wechat?bind=1">
              关联微信
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
