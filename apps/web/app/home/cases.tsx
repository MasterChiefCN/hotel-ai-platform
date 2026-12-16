'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '../../../../packages/client/src';
import type { HomeCaseView } from '../../../../packages/contracts/src/home-cases';
import { Icon } from '../ui';

export function HomeCases() {
  const [items, setItems] = useState<HomeCaseView[]>([]);
  const [paused, setPaused] = useState(false);
  const strip = useRef<HTMLUListElement>(null);
  const cycleStart = useRef<HTMLLIElement>(null);
  const cycleWidth = useRef(0);
  const holdUntil = useRef(0);

  useEffect(() => {
    let active = true;
    void api<HomeCaseView[]>('/public/home-cases')
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch(() => {
        /* 首页入口可独立使用。 */
      });
    return () => {
      active = false;
    };
  }, []);

  const looping = items.length > 1;
  // Each copy repeats the entire sequence, including when only a few cases are configured.
  const repeated = looping
    ? Array.from({ length: Math.ceil(5 / items.length) }, () => items).flat()
    : items;

  useEffect(() => {
    const row = strip.current;
    const first = cycleStart.current;
    if (!row || !first || !looping) return;
    function measure() {
      if (!row || !first) return;
      const prior = cycleWidth.current;
      const width = first.offsetLeft - (row.firstElementChild as HTMLElement).offsetLeft;
      if (!width || width === prior) return;
      const phase = prior ? (((row.scrollLeft % prior) + prior) % prior) / prior : 0;
      cycleWidth.current = width;
      row.scrollLeft = width * (1 + phase);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(first);
    return () => {
      observer.disconnect();
      cycleWidth.current = 0;
    };
  }, [items, looping]);

  useEffect(() => {
    const row = strip.current;
    if (!row || !looping || paused) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let id = 0;
    let last = 0;
    let remainder = 0;
    function advance(time: number) {
      if (!row) return;
      if (
        last &&
        !motion.matches &&
        !document.hidden &&
        !row.matches(':hover') &&
        time > holdUntil.current
      ) {
        remainder += Math.min(40, time - last) * 0.027;
        if (remainder >= 1) {
          const pixels = Math.floor(remainder);
          row.scrollLeft += pixels;
          remainder -= pixels;
        }
      }
      last = time;
      id = requestAnimationFrame(advance);
    }
    id = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(id);
  }, [looping, paused]);

  function wrap() {
    const row = strip.current;
    const width = cycleWidth.current;
    if (!row || !width) return;
    if (row.scrollLeft < width * 0.4) row.scrollLeft += width;
    else if (row.scrollLeft >= width * 2) row.scrollLeft -= width;
  }

  function move(direction: number) {
    const row = strip.current;
    if (!row) return;
    const card = row.querySelector('li');
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const step = (card?.getBoundingClientRect().width ?? row.clientWidth) + gap;
    holdUntil.current = performance.now() + 1800;
    row.scrollBy({
      left: step * direction,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  if (!items.length) return null;
  return (
    <section className="home-cases" aria-labelledby="home-cases-heading">
      <div className="home-cases-heading">
        <h2 id="home-cases-heading">效果展示</h2>
        {looping && (
          <div className="home-cases-actions">
            <button
              className="icon-button home-case-nav is-back"
              type="button"
              aria-label="上一张案例"
              onClick={() => move(-1)}
            >
              <Icon name="arrow" size={17} />
            </button>
            <button
              className="icon-button home-case-nav"
              type="button"
              aria-label="下一张案例"
              onClick={() => move(1)}
            >
              <Icon name="arrow" size={17} />
            </button>
            <button
              className="icon-button home-case-nav home-case-motion"
              type="button"
              aria-label={paused ? '播放案例滚动' : '暂停案例滚动'}
              onClick={() => setPaused((value) => !value)}
            >
              <Icon name={paused ? 'play' : 'pause'} size={15} />
            </button>
          </div>
        )}
      </div>
      <ul
        className="home-cases-strip"
        ref={strip}
        onScroll={wrap}
        onTouchStart={() => {
          holdUntil.current = performance.now() + 1800;
        }}
        onTouchEnd={() => {
          holdUntil.current = performance.now() + 1800;
        }}
        onWheel={() => {
          holdUntil.current = performance.now() + 1800;
        }}
      >
        {(looping ? [0, 1, 2] : [1]).map((copy) =>
          repeated.map((item, index) => (
            <li
              key={copy + ':' + index}
              ref={copy === 1 && index === 0 ? cycleStart : undefined}
              aria-hidden={copy !== 1 || index >= items.length ? true : undefined}
            >
              <article className="home-case-card">
                <img
                  src={item.imageUrl}
                  alt=""
                  loading={copy === 1 && index < 5 ? 'eager' : 'lazy'}
                  decoding="async"
                  draggable={false}
                />
                <span className="home-case-text">
                  <strong>{item.title}</strong>
                  {item.description && <span>{item.description}</span>}
                </span>
              </article>
            </li>
          )),
        )}
      </ul>
    </section>
  );
}
