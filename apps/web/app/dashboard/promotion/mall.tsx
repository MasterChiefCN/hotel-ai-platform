'use client';

import Image from 'next/image';
import { useMemo, useState } from 'react';
import { parseCredits } from '../../../../../packages/contracts/src/credits';
import type {
  PromotionList,
  PromotionProduct,
  PromotionRedemption,
} from '../../../../../packages/contracts/src/promotion';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { productProgress } from './format';
import { RedeemModal } from './redeem-modal';

const PAGE_SIZE = 20;

export function PromotionMall({
  balance,
  products,
  page,
  error,
  loading,
  isGuest = false,
  onRequireAuth,
  onLoadPage,
  onRedeemed,
}: {
  balance: string;
  products?: PromotionList<PromotionProduct>;
  page: number;
  error: string;
  loading: boolean;
  isGuest?: boolean;
  onRequireAuth?: () => void;
  onLoadPage: (nextPage: number) => void;
  onRedeemed: (redemption: PromotionRedemption) => void;
}) {
  const [selected, setSelected] = useState<PromotionProduct>();
  const [onlyAffordable, setOnlyAffordable] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);

  const visibleItems = useMemo(() => {
    if (!products) return [];
    let list = [...products.items];
    if (onlyAffordable) {
      list = list.filter((product) => productProgress(balance, product.pointCost).canRedeem);
    }
    if (sortAsc) {
      list.sort((a, b) => {
        const diff = parseCredits(a.pointCost) - parseCredits(b.pointCost);
        return diff < 0n ? -1 : diff > 0n ? 1 : 0;
      });
    }
    return list;
  }, [products, onlyAffordable, sortAsc, balance]);

  const pageCount = products ? Math.max(1, Math.ceil(products.total / PAGE_SIZE)) : 1;

  return (
    <section className="pr-mall-section" aria-labelledby="promo-mall-title" aria-busy={loading}>
      <div className="pr-panel pr-mall-toolbar">
        <div className="pr-mall-toolbar-meta">
          <h2 id="promo-mall-title">积分商城</h2>
          <p>
            {isGuest ? (
              '展示全平台公开兑换商品，登录后可使用推广积分兑换。'
            ) : (
              <>
                可用余额 <strong className="pr-num">{balance}</strong> 推广积分 ·
                可兑换平台订阅和现金奖励
              </>
            )}
          </p>
        </div>
        {!isGuest && (
          <div className="pr-mall-controls">
            <label className="pr-check-pill">
              <input
                type="checkbox"
                checked={onlyAffordable}
                onChange={(event) => setOnlyAffordable(event.target.checked)}
              />
              <span>只看积分足够的商品</span>
            </label>
            <button
              type="button"
              className={`pr-outline-btn${sortAsc ? ' is-active' : ''}`}
              aria-pressed={sortAsc}
              onClick={() => setSortAsc((prev) => !prev)}
            >
              {sortAsc ? '按积分低→高 ✓' : '按积分排序'}
            </button>
          </div>
        )}
      </div>

      {error && <ErrorNotice message={error} retry={() => onLoadPage(page)} />}
      {loading && !products && (
        <div className="pr-panel pr-mall-loading">
          <Skeleton label="正在加载积分商城商品" />
        </div>
      )}

      {products && products.items.length === 0 && (
        <div className="pr-panel pr-empty-box">
          <Icon name="card" size={28} />
          <h3>暂无上架商品</h3>
        </div>
      )}

      {products && products.items.length > 0 && visibleItems.length === 0 && (
        <div className="pr-panel pr-empty-box">
          <Icon name="search" size={26} />
          <h3>当前暂无满足余额条件的商品</h3>
          <p>可查看全部商品及所需积分。</p>
          <button type="button" className="pr-outline-btn" onClick={() => setOnlyAffordable(false)}>
            查看全部商品
          </button>
        </div>
      )}

      {products && visibleItems.length > 0 && (
        <>
          <ul className="promo-products">
            {visibleItems.map((product) => {
              const status = productProgress(balance, product.pointCost);
              return (
                <li key={product.id} className="pr-panel pr-product-card">
                  <div className="pr-product-media">
                    <Image
                      className="promo-product-image"
                      src={
                        (isGuest
                          ? '/api/v1/public/promotion/mall/products/'
                          : '/api/v1/promotion/mall/products/') +
                        product.id +
                        '/image?v=' +
                        product.revision
                      }
                      alt=""
                      width={480}
                      height={360}
                      unoptimized
                    />
                    {!isGuest && (
                      <span
                        className={`pr-product-badge pr-num ${status.canRedeem ? 'is-ready' : ''}`}
                      >
                        {status.canRedeem
                          ? product.kind === 'CASH'
                            ? '可兑换'
                            : '积分足够'
                          : `${status.percent}%`}
                      </span>
                    )}
                  </div>

                  <div className="promo-product-body">
                    <div className="pr-product-copy">
                      <h3>{product.name}</h3>
                      {product.kind === 'CASH' ? (
                        <div className="pr-product-cash pr-num">
                          <strong>¥{product.cashAmount}</strong>
                          <span>支付宝现金</span>
                        </div>
                      ) : (
                        <div className="pr-product-subscription">
                          <strong>{product.planName} · 30 天</strong>
                          <span>{product.periodCredits} 套餐积分</span>
                        </div>
                      )}
                      <div className="pr-product-cost">
                        <span>所需推广积分</span>
                        <strong className="pr-num">{product.pointCost}</strong>
                      </div>
                      <div className="pr-track pr-track-thin" aria-hidden="true">
                        <div
                          className={`pr-track-fill${status.canRedeem ? ' is-green' : ''}`}
                          style={{ width: `${status.percent}%` }}
                        />
                      </div>
                    </div>

                    {isGuest ? (
                      <button
                        type="button"
                        className="pr-primary-btn pr-full-btn"
                        onClick={() => onRequireAuth?.()}
                      >
                        登录后兑换
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={
                          status.canRedeem
                            ? 'pr-primary-btn pr-full-btn'
                            : 'pr-disabled-btn pr-full-btn'
                        }
                        disabled={!status.canRedeem}
                        onClick={() => setSelected(product)}
                      >
                        {status.canRedeem
                          ? '兑换'
                          : status.isNegative
                            ? '余额为负暂不可兑'
                            : `还差 ${status.shortfall} 积分`}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {products.total > PAGE_SIZE && (
            <nav className="pr-panel pr-pagination pr-mall-pagination" aria-label="商城商品分页">
              <small>共 {products.total} 款商品</small>
              <div className="pr-pagination-controls">
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={loading || page <= 1}
                  onClick={() => onLoadPage(page - 1)}
                >
                  ‹
                </button>
                <span className="pr-num" aria-label={`第 ${page} 页，共 ${pageCount} 页`}>
                  {page} / {pageCount}
                </span>
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={loading || page * PAGE_SIZE >= products.total}
                  onClick={() => onLoadPage(page + 1)}
                >
                  ›
                </button>
              </div>
            </nav>
          )}
        </>
      )}

      {selected && (
        <RedeemModal
          product={selected}
          balance={balance}
          onClose={() => setSelected(undefined)}
          onProductConflict={() => onLoadPage(page)}
          onRedeemed={(redemption) => {
            setSelected(undefined);
            onRedeemed(redemption);
          }}
        />
      )}
    </section>
  );
}
