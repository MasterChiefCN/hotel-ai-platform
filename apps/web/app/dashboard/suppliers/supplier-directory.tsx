'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  findSupplyCategory,
  supplyCategoryCoverUrl,
  type SupplyCategoryCard,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { dashboardSuppliers } from '../../guest-intent';
import { ErrorNotice, Icon, Skeleton } from '../../ui';

export default function SupplierDirectory() {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SupplyCategoryCard[]>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ q: query });
    api<SupplyCategoryCard[]>(`/public/hotel-suppliers/categories?${params}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [query, refresh]);

  function resetResult() {
    setError('');
    setData(undefined);
    setRefresh((value) => value + 1);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setQuery(input.trim());
    resetResult();
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>酒店供应链</h1>
          <p>选择品类查看商品、系列及供货公司。</p>
        </div>
      </div>
      <div className="supply-search-area">
        <form className="supply-search" role="search" onSubmit={search}>
          <Icon name="search" size={19} />
          <input
            aria-label="搜索品类、公司或商品"
            placeholder="输入品类、公司或商品名称"
            type="search"
            maxLength={120}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
          />
          <button type="submit">搜索</button>
        </form>
      </div>
      <section aria-label="供应链品类">
        {error ? (
          <ErrorNotice message={error} retry={resetResult} />
        ) : data ? (
          <>
            <p className="supply-result-count" aria-live="polite">
              共 {data.length} 个品类
            </p>
            {data.length ? (
              <div className="supply-cards">
                {data.map(({ key, supplierName, coverImageId }) => {
                  const category = findSupplyCategory(key);
                  if (!category) return null;
                  return (
                    <Link
                      key={key}
                      href={`${dashboardSuppliers}/categories/${key}`}
                      className="supply-card"
                    >
                      <div className="supply-card-photo">
                        {coverImageId ? (
                          <Image
                            src={supplyCategoryCoverUrl(coverImageId, 'public')}
                            alt=""
                            fill
                            unoptimized
                          />
                        ) : (
                          <Icon name="image" size={38} />
                        )}
                      </div>
                      <div className="supply-card-body supply-category-card-body">
                        <h2>{category.name}</h2>
                        <p>{category.group}</p>
                        <p>{supplierName}</p>
                        <Icon name="arrow" size={17} />
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="supply-empty">
                <Icon name={query ? 'search' : 'image'} size={26} />
                <h2>{query ? '没有找到符合条件的品类' : '暂无上架品类'}</h2>
                {query && (
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      setInput('');
                      setQuery('');
                      resetResult();
                    }}
                  >
                    清除搜索
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <Skeleton label="正在加载品类" />
        )}
      </section>
    </>
  );
}
