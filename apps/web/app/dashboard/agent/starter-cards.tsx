import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '../../../../../packages/client/src';
import {
  isStarterImage,
  starterCover,
  starterCovers,
  starterNoCover,
  type AgentStarterCard,
  type StarterImage,
} from '../../../../../packages/contracts/src/agent-starters';
import { Icon } from '../../ui';
import { starterImageColor } from './starter-image-color';

function StarterCard({
  card,
  onSelect,
  duplicate,
  index,
}: {
  card: AgentStarterCard;
  onSelect: (prompt: string) => void;
  duplicate: boolean;
  index: number;
}) {
  const cover = starterCover(card);
  const custom = isStarterImage(cover);
  const hasCover = cover !== starterNoCover;
  const preset = !custom && hasCover ? starterCovers[cover] : undefined;
  const [sample, setSample] = useState<{ source: StarterImage; color: string }>();
  const imageColor = sample?.source === cover ? sample.color : undefined;
  const tint = imageColor ? `color-mix(in srgb, ${imageColor} 28%, white)` : preset?.tint;
  return (
    <button
      type="button"
      className="agent-starter"
      data-has-cover={hasCover}
      title={card.prompt}
      aria-hidden={duplicate || undefined}
      tabIndex={duplicate ? -1 : undefined}
      style={
        {
          '--starter-tint': tint,
          '--starter-float-delay': `${-(index % 3) * 1.5}s`,
        } as CSSProperties
      }
      onMouseDown={duplicate ? (event) => event.preventDefault() : undefined}
      onClick={() => onSelect(card.prompt)}
    >
      <strong>{card.title}</strong>
      <small>{card.description}</small>
      <span className="agent-starter-action" aria-hidden="true">
        立即创作 <Icon name="arrow" size={13} />
      </span>
      {hasCover && (
        <span className="agent-starter-art" data-art={custom ? 'custom' : cover} aria-hidden="true">
          <img
            key={cover}
            draggable={false}
            alt=""
            src={custom ? cover : `/agent-starters/${cover}.webp`}
            onLoad={(event) => {
              if (!custom) return;
              const color = starterImageColor(event.currentTarget);
              if (color) setSample({ source: cover, color });
            }}
          />
        </span>
      )}
    </button>
  );
}

function wrapOffset(offset: number, width: number) {
  const phase = ((offset % width) + width) % width;
  // The browser can round scrollLeft below the start of a fractional-width copy.
  return width + (width - phase <= 0.5 ? 0 : phase);
}

function StarterCarousel({
  cards,
  onSelect,
}: {
  cards: AgentStarterCard[];
  onSelect: (prompt: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const cycleWidth = useRef(0);
  const hovering = useRef(false);
  const touching = useRef(false);
  const holdUntil = useRef(0);
  const [columns, setColumns] = useState(3);
  const [reduced, setReduced] = useState(false);
  const [paused, setPaused] = useState(false);
  const count = cards.length;
  const visible = Math.min(columns, count);
  const canScroll = count > visible;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useLayoutEffect(() => {
    const row = viewport.current;
    if (!row) return;
    function measure(width: number) {
      setColumns(width >= 780 ? 3 : width >= 520 ? 2 : 1);
    }
    measure(row.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      measure(entry.contentRect.width);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const row = viewport.current;
    const first = row?.children[0];
    const middle = row?.children[count];
    if (!canScroll || !row || !first || !middle) {
      cycleWidth.current = 0;
      return;
    }
    const measure = () => {
      const width = middle.getBoundingClientRect().left - first.getBoundingClientRect().left;
      const previous = cycleWidth.current;
      if (!width || width === previous) return;
      const phase = previous ? (wrapOffset(row.scrollLeft, previous) - previous) / previous : 0;
      cycleWidth.current = width;
      row.scrollLeft = width * (1 + phase);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(first);
    return () => observer.disconnect();
  }, [canScroll, count]);

  useEffect(() => {
    const row = viewport.current;
    if (!row || !canScroll || paused || reduced) return;
    const section = row.parentElement;
    let previousTime = 0;
    let remainder = 0;
    let frame = 0;
    const advance = (time: number) => {
      const width = cycleWidth.current;
      const focus = document.activeElement;
      if (
        width &&
        previousTime &&
        !document.hidden &&
        !hovering.current &&
        !touching.current &&
        time > holdUntil.current &&
        !(focus?.matches(':focus-visible') && section?.contains(focus))
      ) {
        // Carry fractional pixels across frames for a steady speed at any refresh rate.
        remainder += Math.min(40, time - previousTime) * 0.047;
        const pixels = Math.floor(remainder);
        if (pixels) {
          row.scrollLeft = wrapOffset(row.scrollLeft + pixels, width);
          remainder -= pixels;
        }
      }
      previousTime = time;
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [canScroll, paused, reduced]);

  function hold() {
    holdUntil.current = performance.now() + 1500;
  }

  function finishTouch() {
    touching.current = false;
    hold();
  }

  function move(direction: number) {
    const row = viewport.current;
    const width = cycleWidth.current;
    if (!row || !width) return;
    hold();
    const offset = wrapOffset(row.scrollLeft, width);
    if (Math.abs(row.scrollLeft - offset) > 1) row.scrollLeft = offset;
    const step = width / count;
    row.scrollTo({
      left: (Math.round(offset / step) + direction) * step,
      behavior: reduced ? 'instant' : 'smooth',
    });
  }

  return (
    <section
      className="agent-starters-section agent-stagger-item agent-stagger-5"
      aria-label="快捷卡片"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') hovering.current = true;
      }}
      onPointerLeave={() => {
        hovering.current = false;
      }}
      onKeyDown={(event) => {
        if (!canScroll || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        viewport.current?.focus({ preventScroll: true });
        move(event.key === 'ArrowRight' ? 1 : -1);
      }}
    >
      <div
        className="agent-starter-viewport"
        ref={viewport}
        tabIndex={-1}
        style={{ '--visible': visible } as CSSProperties}
        onTouchStart={() => {
          touching.current = true;
          hold();
        }}
        onTouchCancel={finishTouch}
        onTouchEnd={finishTouch}
        onWheel={hold}
        onScrollEnd={(event) => {
          const row = event.currentTarget;
          const width = cycleWidth.current;
          if (!width || touching.current || row.matches(':focus-visible, :has(:focus-visible)'))
            return;
          const offset = wrapOffset(row.scrollLeft, width);
          if (Math.abs(row.scrollLeft - offset) > 1) row.scrollLeft = offset;
        }}
      >
        {(canScroll ? [0, 1, 2] : [1]).map((copy) =>
          cards.map((card, index) => (
            <StarterCard
              key={copy + ':' + card.id}
              card={card}
              onSelect={onSelect}
              duplicate={copy !== 1}
              index={index}
            />
          )),
        )}
      </div>
      {canScroll && (
        <div className="agent-starters-controls">
          <button
            type="button"
            className="starter-prev"
            aria-label="上一张"
            onClick={() => move(-1)}
          >
            <Icon name="arrow" size={15} />
          </button>
          <button type="button" aria-label="下一张" onClick={() => move(1)}>
            <Icon name="arrow" size={15} />
          </button>
          {!reduced && (
            <button
              type="button"
              aria-label={paused ? '播放卡片滚动' : '暂停卡片滚动'}
              onClick={() => setPaused((value) => !value)}
            >
              <Icon name={paused ? 'play' : 'pause'} size={15} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function AgentStarterCards({
  onSelect,
  isGuest = false,
  guestItems,
}: {
  onSelect: (prompt: string) => void;
  isGuest?: boolean;
  guestItems?: AgentStarterCard[];
}) {
  const [cards, setCards] = useState<AgentStarterCard[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isGuest) return;
    let active = true;
    let request = 0;
    async function refresh() {
      const current = ++request;
      try {
        const items = await api<AgentStarterCard[]>('/agent/starters');
        if (active && request === current) {
          setCards(items);
          setFailed(false);
        }
      } catch {
        if (active && request === current) setFailed(true);
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [attempt, isGuest]);

  if (failed && !isGuest && !cards.length)
    return (
      <div className="agent-starters-error">
        <span role="status">快捷卡片加载失败</span>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFailed(false);
            setAttempt((current) => current + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  const items = isGuest ? guestItems : cards;
  if (!items?.length) return null;
  return (
    <StarterCarousel
      key={items.map((card) => card.id).join(',')}
      cards={items}
      onSelect={onSelect}
    />
  );
}
