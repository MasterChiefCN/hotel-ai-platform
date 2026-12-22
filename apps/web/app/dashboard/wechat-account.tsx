'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../packages/client/src';
import type { WechatIdentityView } from '../../../../packages/contracts/src/social-login';
import { date, ErrorNotice } from '../ui';
import WechatIcon from '../wechat-icon';

export const wechatBindHref = '/login/wechat?bind=1';

export default function WechatAccount({
  onStatusChange,
}: {
  onStatusChange?(value: WechatIdentityView): void;
}) {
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
          onStatusChange?.(result);
        }
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [revision, onStatusChange]);

  return (
    <div className="st-setting-row">
      <div className="st-row-top">
        <div className="st-row-lead">
          <span className="st-row-icon" aria-hidden="true">
            <WechatIcon />
          </span>
          <div className="st-row-copy">
            <div className="st-row-title">
              <strong>微信账号</strong>
              {value && (
                <span className={`badge status-label ${value.linked ? 'green' : ''}`}>
                  {value.linked ? '已关联' : '未关联'}
                </span>
              )}
            </div>
            {!value && !error && (
              <p className="st-row-desc" role="status">
                正在读取关联状态…
              </p>
            )}
            {value && (
              <p className="st-row-desc st-num">
                {value.linked
                  ? `关联时间：${value.createdAt ? date(value.createdAt) : '—'}。`
                  : value.available
                    ? '关联后可使用微信登录。'
                    : '平台尚未启用微信登录。'}
              </p>
            )}
          </div>
        </div>
        {value && !value.linked && value.available && (
          <Link className="button outline small-button" href={wechatBindHref}>
            关联微信
          </Link>
        )}
      </div>
      {error && <ErrorNotice message={error} retry={() => setRevision((v) => v + 1)} />}
    </div>
  );
}
