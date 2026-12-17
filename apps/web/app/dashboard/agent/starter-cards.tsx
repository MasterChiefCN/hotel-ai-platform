import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '../../../../../packages/client/src';
import type { AgentStarterIcon } from '../../../../../packages/contracts/src/agent-starter-icons';
import {
  isStarterImage,
  starterCover,
  starterCovers,
  type AgentStarterCard,
} from '../../../../../packages/contracts/src/agent-starters';
import { Icon } from '../../ui';

// Keep this palette stable because saved card IDs select an entry from it.
const starterTones = [
  'amber',
  'blue',
  'blue-gray',
  'violet',
  'pink',
  'teal',
  'green',
  'indigo',
  'sand',
] as const;

const starterIconRules = [
  [/海报|展板|立牌|易拉宝/, 'poster'],
  [/直播|主播/, 'microphone'],
  [/视频|分镜|短片|vlog/i, 'video'],
  [/小红书|种草|笔记/, 'bookOpen'],
  [/社群|会员|老客|客户群|微信群|群发/, 'users'],
  [/改写|润色|重写/, 'edit'],
  [/图片|摄影|修图|配图|插画|封面|主图/, 'image'],
  [/策划|方案|排期/, 'bulb'],
  [/朋友圈|推广|宣传|投放|引流|营销/, 'speaker'],
  [/活动|节日|促销/, 'bulb'],
  [/文案|口号|标题|话术/, 'edit'],
] as const;

function starterIcon({ title, description, icon }: AgentStarterCard): AgentStarterIcon {
  return (
    icon ??
    starterIconRules.find(([pattern]) => pattern.test(title))?.[1] ??
    starterIconRules.find(([pattern]) => pattern.test(description))?.[1] ??
    'document'
  );
}

function starterTone(id: string) {
  // The saved ID is random for new cards and stays the same when a card is edited.
  let toneIndex = 0;
  for (let index = 0; index < id.length; index++) {
    toneIndex = (toneIndex * 31 + id.charCodeAt(index)) % starterTones.length;
  }
  return starterTones[toneIndex]!;
}

function StarterCard({
  card,
  onSelect,
}: {
  card: AgentStarterCard;
  onSelect: (prompt: string) => void;
}) {
  const cover = starterCover(card);
  const preset = cover !== 'icon' && !isStarterImage(cover) ? starterCovers[cover] : null;
  const icon = starterIcon(card);
  return (
    <button
      type="button"
      className="agent-starter"
      title={card.prompt}
      style={{ '--starter-tint': preset?.tint ?? '#d9e4fc' } as CSSProperties}
      onClick={() => onSelect(card.prompt)}
    >
      <strong>{card.title}</strong>
      <small>{card.description}</small>
      <span className="agent-starter-action" aria-hidden="true">
        立即创作 <Icon name="arrow" size={13} />
      </span>
      <span
        className="agent-starter-art"
        data-art={isStarterImage(cover) ? 'custom' : cover}
        aria-hidden="true"
      >
        {cover === 'icon' ? (
          <span className="agent-starter-icon" data-icon={icon} data-tone={starterTone(card.id)}>
            <Icon name={icon} size={44} />
          </span>
        ) : (
          <img
            draggable={false}
            alt=""
            src={isStarterImage(cover) ? cover : `/agent-starters/${cover}.webp`}
          />
        )}
      </span>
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
  const [paused, setPaused] = useState(false);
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
    if (!canScroll || direction || paused || hover || focused || reduced) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !touch.current) setDirection(1);
    }, 3800);
    return () => window.clearInterval(timer);
  }, [canScroll, direction, paused, hover, focused, reduced]);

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
      data-paused={paused}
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
          <span aria-live="off">
            {first + 1} / {count}
          </span>
          <button type="button" aria-label="下一张" onClick={() => move(1)}>
            <Icon name="arrow" size={15} />
          </button>
          {!reduced && (
            <button
              type="button"
              aria-label={paused ? '继续滚动' : '暂停滚动'}
              onClick={() => setPaused(!paused)}
            >
              <Icon name={paused ? 'play' : 'pause'} size={14} />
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
      <div className="agent-starters-controls">
        <span role="status">快捷卡片加载失败</span>
        <button
          type="button"
          className="agent-dock-link"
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
