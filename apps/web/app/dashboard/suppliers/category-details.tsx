'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  findSupplyCategory,
  supplierImageUrl,
  type SupplyCategoryDetail,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { dashboardSuppliers } from '../../guest-intent';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { useDashboard } from '../shell';
import { groupSupplyProducts } from './product-groups';

export default function CategoryDetails({ categoryKey }: { categoryKey: string }) {
  const { isGuest } = useDashboard();
  const category = findSupplyCategory(categoryKey)!;
  const [data, setData] = useState<SupplyCategoryDetail>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    api<SupplyCategoryDetail>(`/public/hotel-suppliers/categories/${categoryKey}`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [categoryKey, reload]);

  const supplierPath = data && `${dashboardSuppliers}/${data.supplierId}?category=${categoryKey}`;

  return (
    <>
      <Link href={dashboardSuppliers} className="supply-back">
        <Icon name="arrow" size={17} />
        返回酒店供应链
      </Link>
      {error ? (
        <ErrorNotice
          message={error}
          retry={() => {
            setError('');
            setReload((count) => count + 1);
          }}
        />
      ) : data && supplierPath ? (
        <>
          <div className="supply-heading supply-category-heading">
            <div>
              <p>{category.group}</p>
              <h1>{category.name}</h1>
              <p>{data.supplierName}</p>
            </div>
            <Link className="button outline" href={supplierPath}>
              {isGuest ? '登录联系供应商' : '联系供应商'}
            </Link>
          </div>
          {groupSupplyProducts(data.products).map(([key, { title, products }]) => (
            <section key={key} className="supply-section supply-series">
              <h2>{title || '商品'}</h2>
              <div className="supply-cards">
                {products.map((product) => (
                  <Link
                    key={product.id}
                    href={supplierPath + `&product=${product.id}`}
                    className="supply-card"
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
                        <Icon name="image" size={34} />
                      )}
                    </div>
                    <div className="supply-card-body">
                      <h3>{product.name}</h3>
                      <div className="supply-card-bottom">
                        <p>
                          建议售价 <strong>¥{product.retailPrice}</strong> / {product.retailUnit}
                        </p>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </>
      ) : (
        <Skeleton label="正在加载品类商品" />
      )}
    </>
  );
}
