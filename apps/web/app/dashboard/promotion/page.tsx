'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import { parseCreditTotal } from '../../../../../packages/contracts/src/credits';
import type {
  PromotionList,
  PromotionPoster,
  PromotionProduct,
  PromotionRedemption,
  PromotionSummary,
} from '../../../../../packages/contracts/src/promotion';
import type { PublicPromotionOverview } from '../../../../../packages/contracts/src/guest';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import {
  formatBpsPercent,
  formatHoldDuration,
  compactDate,
  LEDGER_FILTER_OPTIONS,
  type LedgerFilterKey,
} from './format';
import { PromotionLedgerPanel } from './ledger-panel';
import { PromotionMall } from './mall';
import { PromotionOverviewStrip } from './overview-strip';
import { PosterStudio } from './poster-studio';
import { PromotionRedemptionHistory } from './redemption-history';
import './styles.css';

const views = ['推广概览', '积分商城', '我的兑换'] as const;
type PromotionView = (typeof views)[number];

export default function PromotionCenter() {
  const { isGuest, requireAuth } = useDashboard();
  const [summary, setSummary] = useState<PromotionSummary>();
  const [publicOverview, setPublicOverview] = useState<PublicPromotionOverview>();
  const [summaryPage, setSummaryPage] = useState(1);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilterKey>('ALL');
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [mallProducts, setMallProducts] = useState<PromotionList<PromotionProduct>>();
  const [mallPage, setMallPage] = useState(1);
  const [mallLoading, setMallLoading] = useState(true);
  const [mallError, setMallError] = useState('');

  const [activeRedemptionCount, setActiveRedemptionCount] = useState<number | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);

  const [poster, setPoster] = useState<PromotionPoster>();
  const [rendering, setRendering] = useState(false);
  const [posterError, setPosterError] = useState('');

  const [view, setView] = useState<PromotionView>('推广概览');
  const [submitted, setSubmitted] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const summarySeq = useRef(0);
  const mallSeq = useRef(0);
  const activeCountSeq = useRef(0);
  const rulesWrapRef = useRef<HTMLDivElement>(null);
  const rulesBtnRef = useRef<HTMLButtonElement>(null);

  const fetchSummary = useCallback(
    async (page: number, filter: LedgerFilterKey) => {
      const seq = ++summarySeq.current;
      setSummaryLoading(true);
      setLoadError('');
      if (isGuest) {
        try {
          const result = await api<PublicPromotionOverview>('/public/promotion/overview');
          if (seq === summarySeq.current) {
            setPublicOverview(result);
          }
        } catch (error: unknown) {
          if (seq === summarySeq.current) {
            setLoadError(messageOf(error));
          }
        } finally {
          if (seq === summarySeq.current) {
            setSummaryLoading(false);
          }
        }
        return;
      }
      const kinds = LEDGER_FILTER_OPTIONS.find((item) => item.key === filter)?.kinds ?? '';
      const kindQuery = kinds ? `&kind=${kinds}` : '';
      try {
        const result = await api<PromotionSummary>(`/promotion?page=${page}${kindQuery}`);
        if (seq === summarySeq.current) {
          setSummary(result);
        }
      } catch (error: unknown) {
        if (seq === summarySeq.current) {
          setLoadError(messageOf(error));
        }
      } finally {
        if (seq === summarySeq.current) {
          setSummaryLoading(false);
        }
      }
    },
    [isGuest],
  );

  const fetchMall = useCallback(
    async (page: number) => {
      const seq = ++mallSeq.current;
      setMallLoading(true);
      setMallError('');
      try {
        const endpoint = isGuest
          ? `/public/promotion/mall/products?page=${page}`
          : `/promotion/mall/products?page=${page}`;
        const result = await api<PromotionList<PromotionProduct>>(endpoint);
        if (seq === mallSeq.current) {
          setMallProducts(result);
        }
      } catch (error: unknown) {
        if (seq === mallSeq.current) {
          setMallError(messageOf(error));
        }
      } finally {
        if (seq === mallSeq.current) {
          setMallLoading(false);
        }
      }
    },
    [isGuest],
  );

  const fetchActiveRedemptionCount = useCallback(async () => {
    if (isGuest) return;
    const seq = ++activeCountSeq.current;
    try {
      const result = await api<PromotionList<PromotionRedemption>>(
        '/promotion/mall/redemptions?page=1&status=PENDING,APPROVED,PROCESSING',
      );
      if (seq === activeCountSeq.current) {
        setActiveRedemptionCount(result.total);
      }
    } catch {
      // Badge count is supplemental; keep existing count on transient failure.
    }
  }, [isGuest]);

  useEffect(() => {
    void fetchSummary(summaryPage, ledgerFilter);
  }, [fetchSummary, summaryPage, ledgerFilter]);

  useEffect(() => {
    void fetchMall(mallPage);
  }, [fetchMall, mallPage]);

  useEffect(() => {
    void fetchActiveRedemptionCount();
  }, [fetchActiveRedemptionCount]);

  useEffect(() => {
    if (!rulesOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (rulesWrapRef.current && !rulesWrapRef.current.contains(event.target as Node)) {
        setRulesOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setRulesOpen(false);
        rulesBtnRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [rulesOpen]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([
        fetchSummary(summaryPage, ledgerFilter),
        fetchMall(mallPage),
        fetchActiveRedemptionCount(),
      ]);
      if (view === '我的兑换') {
        setHistoryRevision((value) => value + 1);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function generatePoster() {
    setRendering(true);
    setPosterError('');
    try {
      setPoster(await api<PromotionPoster>('/promotion/poster', 'POST'));
    } catch (error: unknown) {
      setPosterError(messageOf(error));
    } finally {
      setRendering(false);
    }
  }

  function switchView(nextView: PromotionView) {
    setView(nextView);
    setSubmitted('');
    setRulesOpen(false);
    if (nextView === '推广概览') {
      void fetchSummary(summaryPage, ledgerFilter);
    } else if (nextView === '积分商城') {
      void fetchMall(mallPage);
    }
  }

  function handleLedgerFilterChange(nextFilter: LedgerFilterKey) {
    if (nextFilter === ledgerFilter) {
      void fetchSummary(1, nextFilter);
    } else {
      setLedgerFilter(nextFilter);
      setSummaryPage(1);
    }
  }

  function handleSummaryPageChange(nextPage: number) {
    if (nextPage === summaryPage) {
      void fetchSummary(nextPage, ledgerFilter);
    } else {
      setSummaryPage(nextPage);
    }
  }

  function handleMallPageChange(nextPage: number) {
    if (nextPage === mallPage) {
      void fetchMall(nextPage);
    } else {
      setMallPage(nextPage);
    }
  }

  function handleRedeemed(redemption: PromotionRedemption) {
    setView('我的兑换');
    const period = redemption.subscription;
    setSubmitted(
      period
        ? period.phase === 'SCHEDULED'
          ? `订阅兑换成功，将于 ${compactDate(period.startsAt)} 生效。`
          : '订阅兑换成功，套餐已开通。'
        : '兑换已提交，等待管理员审核。',
    );
    setLedgerFilter('ALL');
    setSummaryPage(1);
    setHistoryRevision((value) => value + 1);
    void fetchSummary(1, 'ALL');
    void fetchMall(mallPage);
    void fetchActiveRedemptionCount();
  }

  const balanceUnits = summary ? parseCreditTotal(summary.balance) : 0n;
  const isNegativeBalance = balanceUnits < 0n;
  const activeEnabled = summary?.enabled ?? publicOverview?.enabled;
  const activeRules = summary?.rules ?? publicOverview?.rules;

  return (
    <section className="promo-center">
      <header className="pr-header">
        <div className="pr-header-copy">
          <div className="pr-title-row">
            <h1>推广中心</h1>
            {activeEnabled !== undefined && (
              <span className={`pr-status-tag${activeEnabled ? ' is-active' : ''}`}>
                <i className="pr-dot" aria-hidden="true" />
                {activeEnabled ? '活动进行中' : '暂未开放'}
              </span>
            )}
          </div>
          <p className="pr-subtitle">
            邀请新用户注册并开通套餐即可获得推广积分。已到账积分永久有效，可兑换平台订阅或现金奖励。
          </p>
        </div>

        <div className="pr-header-actions" ref={rulesWrapRef}>
          <button
            ref={rulesBtnRef}
            type="button"
            className="pr-outline-btn"
            aria-expanded={rulesOpen}
            aria-controls="promo-rules-popover"
            onClick={() => setRulesOpen((open) => !open)}
          >
            <Icon name="info" size={15} />
            推广规则
          </button>
          <button
            type="button"
            className="pr-outline-btn"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <Icon name="refresh" size={14} />
            {refreshing ? '刷新中…' : '刷新'}
          </button>

          {rulesOpen && (
            <div
              id="promo-rules-popover"
              className="pr-rules-popover"
              role="region"
              aria-label="推广与提现规则"
            >
              <div className="pr-rules-popover-head">
                <strong>推广与提现规则</strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="关闭推广规则"
                  onClick={() => {
                    setRulesOpen(false);
                    rulesBtnRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
              <div className="pr-rules-list">
                <div>
                  <strong>直接邀请奖励</strong>
                  <span>
                    {activeRules
                      ? `当前奖励比例为 ${formatBpsPercent(activeRules.directBps)}。`
                      : ''}
                    直接邀请的好友首次开通、续订和升级均按实付现金计奖（每实付 1
                    元按比例奖励积分）。
                  </span>
                </div>
                <div>
                  <strong>核算与待到账周期</strong>
                  <span>
                    订单支付并确认开通后进入待核对期（
                    {activeRules ? formatHoldDuration(activeRules.holdHours) : '按平台规则核验'}
                    ），到期核验无退款后自动发放至可用余额。
                  </span>
                </div>
                <div>
                  <strong>永久有效与现金兑换</strong>
                  <span>
                    推广积分独立于套餐积分且永久有效。订阅兑换成功后按确认的排期生效。现金兑换经审核后通过支付宝发放。
                  </span>
                </div>
                <div>
                  <strong>退款冲正说明</strong>
                  <span>
                    若已结算订单发生退款，系统将按净实付冲正差额，余额允许为负，后续推广入账将自动优先抵扣。
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {loadError && <ErrorNotice message={loadError} retry={() => void handleRefresh()} />}

      {!isGuest && !summary && summaryLoading && <Skeleton label="正在加载推广中心数据" />}
      {isGuest && !publicOverview && summaryLoading && <Skeleton label="正在加载推广规则" />}

      {isGuest && publicOverview && (
        <>
          <div className="panel guest-unlock-card">
            <span className="guest-unlock-badge">
              {publicOverview.enabled ? '推广活动进行中' : '推广活动暂未开放新邀请'}
            </span>
            <h2>
              直接邀请奖励比例：{formatBpsPercent(publicOverview.rules.directBps)}（核对期{' '}
              {formatHoldDuration(publicOverview.rules.holdHours)}）
            </h2>
            <p className="muted">
              邀请好友注册并开通或升级套餐后，按实付现金金额自动计算推广积分，到账后永久有效。
            </p>
            <div>
              <button
                type="button"
                className="button"
                onClick={() =>
                  requireAuth({
                    actionLabel: '生成个人专属推广海报与邀请链接',
                    returnTo: '/dashboard/promotion',
                  })
                }
              >
                登录生成专属推广海报 <Icon name="arrow" size={16} />
              </button>
            </div>
          </div>

          <PromotionMall
            balance="0.00"
            products={mallProducts}
            page={mallPage}
            error={mallError}
            loading={mallLoading}
            isGuest
            onRequireAuth={() =>
              requireAuth({
                actionLabel: '使用推广积分兑换商品',
                returnTo: '/dashboard/promotion',
              })
            }
            onLoadPage={handleMallPageChange}
            onRedeemed={handleRedeemed}
          />
        </>
      )}

      {!isGuest && summary && (
        <>
          {!summary.enabled && (
            <div className="pr-banner is-info" role="status">
              <Icon name="info" size={17} />
              <div className="pr-banner-body">
                <strong>推广活动暂未开放新邀请</strong>
                <p>
                  暂停生成新海报与绑定新注册归因；已锁规订单将继续核对结算，现有 {summary.balance}{' '}
                  推广积分仍可前往积分商城兑换。
                </p>
              </div>
              {balanceUnits > 0n && view !== '积分商城' && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => switchView('积分商城')}
                >
                  去兑换已有积分 →
                </button>
              )}
            </div>
          )}

          {isNegativeBalance && (
            <div className="pr-banner is-warn" role="status">
              <Icon name="info" size={17} />
              <div className="pr-banner-body">
                <strong>当前推广积分余额为负（{summary.balance}）</strong>
                <p>
                  因关联订单退款冲正或后台核对调整导致负余额。后续新的推广奖励到账后将自动优先抵扣，余额转正并满足商品门槛后即可重新发起兑换。
                </p>
              </div>
            </div>
          )}

          <PromotionOverviewStrip
            summary={summary}
            products={mallProducts?.items ?? []}
            activeView={view}
            onGoMall={() => switchView('积分商城')}
          />

          <nav className="promo-nav" aria-label="推广中心导航">
            {views.map((label) => (
              <button
                key={label}
                type="button"
                aria-pressed={view === label}
                onClick={() => switchView(label)}
              >
                {label}
                {label === '积分商城' && mallProducts && (
                  <span className="pr-nav-badge pr-num" aria-hidden="true">
                    {mallProducts.total}
                  </span>
                )}
                {label === '我的兑换' &&
                  activeRedemptionCount !== null &&
                  activeRedemptionCount > 0 && (
                    <span className="pr-nav-badge is-blue pr-num" aria-hidden="true">
                      {activeRedemptionCount} 进行中
                    </span>
                  )}
              </button>
            ))}
          </nav>

          {view === '推广概览' && (
            <div className="promo-workspace">
              <PosterStudio
                enabled={summary.enabled}
                shareUrl={summary.shareUrl}
                poster={poster}
                rendering={rendering}
                posterError={posterError}
                onGenerate={() => void generatePoster()}
              />
              <PromotionLedgerPanel
                entries={summary.entries}
                total={summary.total}
                page={summaryPage}
                loading={summaryLoading}
                filter={ledgerFilter}
                onFilterChange={handleLedgerFilterChange}
                onPageChange={handleSummaryPageChange}
              />
            </div>
          )}

          {view === '积分商城' && (
            <PromotionMall
              balance={summary.balance}
              products={mallProducts}
              page={mallPage}
              error={mallError}
              loading={mallLoading}
              onLoadPage={handleMallPageChange}
              onRedeemed={handleRedeemed}
            />
          )}

          {view === '我的兑换' && (
            <div className="pr-history-wrap">
              {submitted && (
                <p className="promo-submitted" role="status">
                  {submitted}
                </p>
              )}
              <PromotionRedemptionHistory
                revision={historyRevision}
                onDataLoaded={() => void fetchActiveRedemptionCount()}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
