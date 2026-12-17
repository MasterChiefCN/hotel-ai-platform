import { useEffect, useRef, useState, type CSSProperties } from 'react';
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
}: {
  card: AgentStarterCard;
  onSelect: (prompt: string) => void;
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
      style={{ '--starter-tint': tint } as CSSProperties}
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

function StarterCarousel({
  cards,
  onSelect,
}: {
  cards: AgentStarterCard[];
  onSelect: (prompt: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [columns, setColumns] = useState(3);
  const [start, setStart] = useState(0);
  const [direction, setDirection] = useState(0);
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const count = cards.length;
  const visible = Math.min(columns, count);
  const canScroll = count > visible;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    change();
    media.addEventListener('change', change);
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setColumns(width >= 780 ? 3 : width >= 520 ? 2 : 1);
    });
    observer.observe(viewport.current!);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', change);
    };
  }, []);

  function move(step: number) {
    if (!canScroll || direction) return;
    if (reduced) setStart((current) => (current + step + count) % count);
    else setDirection(step);
  }

  useEffect(() => {
    if (!canScroll || direction || hover || focused || reduced) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !touch.current) setDirection(1);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [canScroll, direction, hover, focused, reduced]);

  // Mount just the entering card during a slide. Stable IDs keep the other artwork moving continuously.
  const first = canScroll ? start : 0;
  const row = Array.from(
    { length: visible + Number(canScroll && !!direction) },
    (_, index) => cards[(first + index + (direction < 0 ? -1 : 0) + count) % count],
  );
  return (
    <section
      className="agent-starters-section agent-stagger-item agent-stagger-5"
      aria-label="快捷卡片"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHover(true);
      }}
      onPointerLeave={() => setHover(false)}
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
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onTouchStart={(event) => {
          const point = event.touches[0];
          touch.current = { x: point.clientX, y: point.clientY };
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(event) => {
          const origin = touch.current;
          touch.current = null;
          if (!origin) return;
          const point = event.changedTouches[0];
          const dx = point.clientX - origin.x;
          if (Math.abs(dx) > Math.max(38, Math.abs(point.clientY - origin.y)))
            move(dx < 0 ? 1 : -1);
        }}
      >
        <div
          className="agent-starters"
          style={{ '--visible': visible } as CSSProperties}
          data-slide={direction}
          onAnimationEnd={(event) => {
            if (event.target !== event.currentTarget) return;
            setStart((first + direction + count) % count);
            setDirection(0);
          }}
        >
          {row.map((card) => (
            <StarterCard key={card.id} card={card} onSelect={onSelect} />
          ))}
        </div>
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
