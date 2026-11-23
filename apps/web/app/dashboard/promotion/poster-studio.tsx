'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import type { PromotionPoster } from '../../../../../packages/contracts/src/promotion';
import Modal from '../../modal';
import { ErrorNotice, Icon } from '../../ui';
import { buildInviteScript } from './format';

export function PosterStudio({
  enabled,
  shareUrl,
  poster,
  rendering,
  posterError,
  onGenerate,
}: {
  enabled: boolean;
  shareUrl: string | null;
  poster?: PromotionPoster;
  rendering: boolean;
  posterError: string;
  onGenerate: () => void;
}) {
  const [notice, setNotice] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const linkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scriptTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (linkTimer.current) clearTimeout(linkTimer.current);
      if (scriptTimer.current) clearTimeout(scriptTimer.current);
    };
  }, []);

  const effectiveUrl = poster?.url ?? shareUrl;

  async function copyLink() {
    if (!effectiveUrl) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(effectiveUrl);
      setCopiedLink(true);
      setNotice('推广链接已复制');
      if (linkTimer.current) clearTimeout(linkTimer.current);
      linkTimer.current = setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      linkRef.current?.focus();
      linkRef.current?.select();
      setNotice('已选中推广链接，可手动复制');
    }
  }

  async function copyScript() {
    if (!effectiveUrl) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(buildInviteScript(effectiveUrl));
      setCopiedScript(true);
      setNotice('酒店同行邀请话术（含专属链接）已复制');
      if (scriptTimer.current) clearTimeout(scriptTimer.current);
      scriptTimer.current = setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      linkRef.current?.focus();
      linkRef.current?.select();
      setNotice('浏览器未开放自动剪贴板，已为你选中推广链接');
    }
  }

  return (
    <section className="pr-panel pr-studio" aria-labelledby="promo-share-title">
      <div className="pr-studio-head">
        <div>
          <h2 id="promo-share-title">专属推广工坊</h2>
          <p>保存海报发给朋友，或直接复制专属注册链接与推荐话术。</p>
        </div>
        {enabled && poster && (
          <button
            type="button"
            className="text-button pr-preview-link"
            onClick={() => setPreviewOpen(true)}
          >
            大图预览
          </button>
        )}
      </div>

      {!enabled ? (
        <div className="pr-poster-disabled">
          <Icon name="poster" size={28} />
          <strong>推广活动暂未开放</strong>
          <p>活动重新开启后可立即生成专属推广海报与邀请链接。</p>
        </div>
      ) : (
        <div className="pr-studio-body">
          {poster ? (
            <div className="pr-poster-ready">
              <div className="pr-poster-frame" onClick={() => setPreviewOpen(true)}>
                <Image
                  className="promo-poster"
                  src={poster.png}
                  alt="含专属注册二维码的智宿AI推广海报"
                  width={720}
                  height={980}
                  unoptimized
                />
                <button
                  type="button"
                  className="pr-poster-zoom-hint"
                  onClick={(event) => {
                    event.stopPropagation();
                    setPreviewOpen(true);
                  }}
                >
                  放大预览
                </button>
              </div>

              <div className="promo-actions">
                <a className="pr-primary-btn" href={poster.png} download="智宿AI推广海报.png">
                  保存海报
                </a>
                <button
                  type="button"
                  className={`pr-outline-btn${copiedLink ? ' is-copied' : ''}`}
                  onClick={() => void copyLink()}
                >
                  <Icon name={copiedLink ? 'check' : 'copy'} size={14} />
                  {copiedLink ? '已复制链接' : '复制链接'}
                </button>
              </div>
            </div>
          ) : (
            <div className="pr-poster-empty">
              <div className="pr-poster-mockup" aria-hidden="true">
                <svg viewBox="0 0 132 168" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect width="132" height="168" rx="10" fill="#202823" />
                  <g opacity="0.32" stroke="#c8ddc8" strokeWidth="1.2">
                    <path d="M26 154V90l32-18v82H26Zm32 0V70l36-18v102H58Zm36 0V86l22 14v54H94Z" />
                  </g>
                  <text x="14" y="28" fill="#c8ddc8" fontSize="12" fontWeight="600">
                    智宿AI
                  </text>
                  <text x="14" y="54" fill="#ffffff" fontSize="13" fontWeight="700">
                    让酒店运营
                  </text>
                  <text x="14" y="72" fill="#c8ddc8" fontSize="13" fontWeight="700">
                    更简单
                  </text>
                  <rect
                    x="14"
                    y="122"
                    width="30"
                    height="30"
                    rx="4"
                    fill="#ffffff"
                    fillOpacity="0.92"
                  />
                  <rect x="19" y="127" width="8" height="8" fill="#171717" />
                  <rect x="31" y="127" width="8" height="8" fill="#171717" />
                  <rect x="19" y="139" width="8" height="8" fill="#171717" />
                  <rect x="31" y="139" width="8" height="8" fill="#171717" />
                </svg>
              </div>
              <div className="pr-poster-empty-copy">
                <strong>生成你的专属推广海报</strong>
                <p>无需开通订阅即可参与。好友扫码注册并购买套餐后，奖励积分自动计入账户。</p>
              </div>
              <button
                type="button"
                className="pr-primary-btn pr-full-btn"
                disabled={rendering}
                onClick={onGenerate}
              >
                {rendering ? '正在生成…' : '生成推广海报'}
              </button>
            </div>
          )}

          {effectiveUrl && (
            <>
              <div className="pr-link-box">
                <input
                  ref={linkRef}
                  className="promo-share-link"
                  aria-label="推广链接"
                  readOnly
                  value={effectiveUrl}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button
                  type="button"
                  className="pr-link-copy-inline"
                  onClick={() => void copyLink()}
                >
                  {copiedLink ? '已复制' : '复制'}
                </button>
              </div>

              <div className="pr-script-card">
                <div className="pr-script-head">
                  <span>酒店同行快捷邀请话术</span>
                  <button type="button" className="text-button" onClick={() => void copyScript()}>
                    {copiedScript ? '✓ 已复制话术' : '一键复制话术'}
                  </button>
                </div>
                <p>
                  “同行朋友推荐一款专门做酒店运营的 AI 工作台「智宿AI」：支持一键修客房图、写 OTA
                  卖点与差评申诉，效率高很多。通过我的专属链接注册即可体验：…”
                </p>
              </div>
            </>
          )}

          {notice && (
            <p role="status" className="promo-notice">
              {notice}
            </p>
          )}
        </div>
      )}

      {posterError && <ErrorNotice message={posterError} />}

      {previewOpen && poster && (
        <Modal
          title="高清推广海报预览"
          className="pr-poster-modal"
          onClose={() => setPreviewOpen(false)}
        >
          <h2>高清推广海报预览</h2>
          <p className="muted">长按或点击下方按钮即可保存高清 PNG 海报。</p>
          <div className="pr-poster-modal-img">
            <Image
              src={poster.png}
              alt="智宿AI 高清推广海报大图"
              width={720}
              height={980}
              unoptimized
            />
          </div>
          <div className="pr-modal-actions">
            <a className="pr-primary-btn" href={poster.png} download="智宿AI推广海报.png">
              保存海报
            </a>
            <button type="button" className="pr-outline-btn" onClick={() => void copyLink()}>
              {copiedLink ? '已复制链接' : '复制链接'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
