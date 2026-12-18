'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  SUPPLIER_PAGE_SIZE,
  supplierImageUrl,
  type PublicSupplyProduct,
  type SupplierPage,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { dashboardSuppliers } from '../../guest-intent';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { useDashboard } from '../shell';

const endpoint = '/public/hotel-suppliers';

export default function SupplierDirectory() {
  const { isGuest } = useDashboard();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SupplierPage<PublicSupplyProduct>>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      ...(query && { q: query }),
    });
    api<SupplierPage<PublicSupplyProduct>>(`${endpoint}?${params}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [query, page, refresh]);

  function resetResult() {
    setError('');
    setData(undefined);
    setRefresh((value) => value + 1);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(input.trim());
    resetResult();
  }

  function changePage(value: number) {
    setPage(value);
    resetResult();
  }

  const pageCount = data ? Math.ceil(data.total / SUPPLIER_PAGE_SIZE) : 0;

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>酒店供应链</h1>
          <p>
            浏览酒店日常消耗品和建议售价，{isGuest ? '登录后可查看' : '查看'}供货详情并联系供应商。
          </p>
        </div>
      </div>
      <div className="supply-search-area">
        <form className="supply-search" role="search" onSubmit={search}>
          <Icon name="search" size={19} />
          <input
            aria-label="搜索产品"
            placeholder="输入产品名称"
            type="search"
            maxLength={120}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
          />
          <button type="submit">搜索</button>
        </form>
      </div>
      <section aria-label="用品列表">
        {error ? (
          <ErrorNotice message={error} retry={resetResult} />
        ) : data ? (
          <>
            <p className="supply-result-count" aria-live="polite">
              共 {data.total} 款用品
            </p>
            {data.items.length ? (
              <div className="supply-cards">
                {data.items.map((product) => {
                  const detail = `${dashboardSuppliers}/${product.supplierId}`;
                  return (
                    <Link
                      key={product.id}
                      href={
                        isGuest
                          ? `/?auth=login&returnTo=${encodeURIComponent(detail)}#home-access`
                          : detail
                      }
                      className="supply-card"
                      aria-label={`${product.name}，${isGuest ? '登录查看' : '查看'}供货详情`}
                    >
                      <div className="supply-card-photo">
                        {product.coverImageId ? (
                          <Image
                            src={supplierImageUrl(product.coverImageId, 'cover')}
                            alt=""
                            fill
                            unoptimized
                          />
                        ) : (
                          <Icon name="image" size={38} />
                        )}
                      </div>
                      <div className="supply-card-body">
                        <h2>{product.name}</h2>
                        <div className="supply-card-bottom">
                          <p>
                            建议售价 <strong>¥{product.retailPrice}</strong> / {product.retailUnit}
                          </p>
                          <span>
                            {isGuest ? '登录查看' : '供货详情'} <Icon name="arrow" size={16} />
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="supply-empty">
                <Icon name={query ? 'search' : 'image'} size={26} />
                <h2>{query ? '没有找到符合条件的用品' : '暂无展示用品'}</h2>
                {query && (
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      setInput('');
                      setQuery('');
                      setPage(1);
                      resetResult();
                    }}
                  >
                    清除搜索
                  </button>
                )}
              </div>
            )}
            {(pageCount > 1 || page > 1) && (
              <nav className="supply-pagination" aria-label="用品分页">
                <button
                  className="outline"
                  disabled={page <= 1}
                  onClick={() => changePage(page - 1)}
                >
                  上一页
                </button>
                <span>第 {page} 页</span>
                <button
                  className="outline"
                  disabled={page >= pageCount}
                  onClick={() => changePage(page + 1)}
                >
                  下一页
                </button>
              </nav>
            )}
          </>
        ) : (
          <Skeleton label="正在加载用品" />
        )}
      </section>
    </>
  );
}
