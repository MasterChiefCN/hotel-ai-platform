'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  supplierImageUrl,
  type SupplierDetail,
  type SupplierProduct,
  type SupplierProductPricing,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { dashboardSuppliers } from '../../guest-intent';
import Modal from '../../modal';
import { ErrorNotice, Icon, Skeleton } from '../../ui';
import { useDashboard } from '../shell';

function ProductGallery({ product }: { product: SupplierProduct }) {
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const imageId = product.imageIds[selected];
  if (!imageId) return null;
  const label = `${product.name}图片 ${selected + 1}`;
  const url = supplierImageUrl(imageId, 'detail');
  return (
    <div className="supply-gallery">
      <button
        className="supply-gallery-photo"
        type="button"
        aria-label={`放大${label}`}
        onClick={() => setExpanded(true)}
      >
        <Image src={url} alt={label} fill unoptimized />
      </button>
      {product.imageIds.length > 1 && (
        <div className="supply-gallery-thumbnails" role="group" aria-label={`${product.name}图片`}>
          {product.imageIds.map((id, index) => (
            <button
              key={id}
              type="button"
              aria-label={`查看第 ${index + 1} 张图片`}
              aria-pressed={selected === index}
              onClick={() => setSelected(index)}
            >
              <Image src={supplierImageUrl(id, 'detail')} alt="" fill unoptimized />
            </button>
          ))}
        </div>
      )}
      {expanded && (
        <Modal title={label} className="supply-photo-modal" onClose={() => setExpanded(false)}>
          <Image src={url} alt={label} width={860} height={650} unoptimized />
        </Modal>
      )}
    </div>
  );
}

function ProductCard({ product }: { product: SupplierProduct & SupplierProductPricing }) {
  return (
    <article className="supply-product">
      <ProductGallery product={product} />
      <div className="supply-product-body">
        <h3>{product.name}</h3>
        <dl>
          <div>
            <dt>规格</dt>
            <dd>{product.spec}</dd>
          </div>
          <div>
            <dt>供货价</dt>
            <dd className="supply-price">
              ¥{product.supplyPrice} / {product.supplyUnit}
            </dd>
          </div>
          <div>
            <dt>建议售价</dt>
            <dd>
              ¥{product.retailPrice} / {product.retailUnit}
            </dd>
          </div>
          <div>
            <dt>起订量</dt>
            <dd>
              {product.minimum} {product.minimumUnit}
            </dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

function phoneHref(phone: string) {
  const [number = '', extension] = phone.split(/[转#]/);
  const base = number.replace(/[^\d+]/g, '');
  return `tel:${base}${extension ? `;ext=${extension.trim()}` : ''}`;
}

export default function SupplierDetails({ id }: { id: string }) {
  const { isGuest } = useDashboard();
  const [supplier, setSupplier] = useState<SupplierDetail>();
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (isGuest) return;
    let active = true;
    api<SupplierDetail>(`/hotel-suppliers/${encodeURIComponent(id)}`)
      .then((data) => {
        if (active) setSupplier(data);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401) setLocked(true);
        else setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [id, isGuest, reload]);

  const returnTo = encodeURIComponent(`${dashboardSuppliers}/${id}`);

  return (
    <>
      <Link href={dashboardSuppliers} className="supply-back">
        <Icon name="arrow" size={17} />
        返回酒店供应链
      </Link>
      {isGuest || locked ? (
        <div className="supply-empty supply-login">
          <Icon name="shield" size={26} />
          <h1>登录后查看供货详情</h1>
          <div>
            <Link
              className="button small-button"
              href={`/?auth=login&returnTo=${returnTo}#home-access`}
            >
              登录
            </Link>
            <Link
              className="button outline small-button"
              href={`/?auth=register&returnTo=${returnTo}#home-access`}
            >
              注册
            </Link>
          </div>
        </div>
      ) : error ? (
        <ErrorNotice
          message={error}
          retry={() => {
            setError('');
            setReload((value) => value + 1);
          }}
        />
      ) : supplier ? (
        <>
          <div className="supply-heading supply-detail-heading">
            <div>
              <h1>{supplier.name}</h1>
              <ul className="supply-tags" aria-label="主营品类">
                {supplier.categories.map((category) => (
                  <li key={category}>{category}</li>
                ))}
              </ul>
            </div>
            <aside className="supply-contact" aria-label="联系供应商">
              <h2>联系供应商</h2>
              <span>{supplier.contactName}</span>
              <a href={phoneHref(supplier.contactPhone)}>{supplier.contactPhone}</a>
            </aside>
          </div>

          <section className="supply-section" aria-labelledby="supply-products-title">
            <h2 id="supply-products-title">主推产品</h2>
            <div className="supply-products">
              {supplier.products.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>

          {(supplier.terms.length > 0 || supplier.partners || supplier.notes) && (
            <div className="supply-info">
              {supplier.terms.length > 0 && (
                <section>
                  <h2>供货条件</h2>
                  <ul className="supply-terms">
                    {supplier.terms.map((term) => (
                      <li key={term}>
                        <Icon name="check" size={16} />
                        {term}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {supplier.partners && (
                <section>
                  <h2>现有合作酒店</h2>
                  <p>{supplier.partners}</p>
                </section>
              )}
              {supplier.notes && (
                <section>
                  <h2>补充说明</h2>
                  <p>{supplier.notes}</p>
                </section>
              )}
            </div>
          )}
        </>
      ) : (
        <Skeleton label="正在加载供应商详情" />
      )}
    </>
  );
}
