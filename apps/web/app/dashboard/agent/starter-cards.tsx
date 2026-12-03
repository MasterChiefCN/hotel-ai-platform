import { useEffect, useState } from 'react';
import { api } from '../../../../../packages/client/src';
import type { AgentStarterIcon } from '../../../../../packages/contracts/src/agent-starter-icons';
import type { AgentStarterCard } from '../../../../../packages/contracts/src/agent-starters';
import { Icon } from '../../ui';

const batchSize = 3;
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

function shuffle(cards: AgentStarterCard[]) {
  const shuffled = [...cards];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
  }
  return shuffled;
}

function pickBatch(cards: AgentStarterCard[], current: AgentStarterCard[] = []) {
  const currentIds = new Set(current.map(({ id }) => id));
  const available = shuffle(cards.filter(({ id }) => !currentIds.has(id)));
  return [...available, ...shuffle(current)].slice(0, batchSize);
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
  const [batch, setBatch] = useState<AgentStarterCard[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isGuest) {
      const items = guestItems ?? [];
      setFailed(false);
      setCards(items);
      setBatch(pickBatch(items));
      return;
    }
    let active = true;
    void api<AgentStarterCard[]>('/agent/starters')
      .then((items) => {
        if (!active) return;
        setCards(items);
        setBatch(pickBatch(items));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt, isGuest, guestItems]);

  if (failed)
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
  if (!batch.length) return null;

  return (
    <section
      className="agent-starters-section agent-stagger-item agent-stagger-5"
      aria-label="快捷卡片"
    >
      <div className="agent-starters">
        {batch.map((card) => {
          const { id, title, description, prompt } = card;
          const icon = starterIcon(card);
          return (
            <button
              type="button"
              className="agent-starter"
              key={id}
              onClick={() => onSelect(prompt)}
            >
              <span className="agent-starter-heading">
                <span
                  className="agent-starter-icon"
                  data-icon={icon}
                  data-tone={starterTone(id)}
                  aria-hidden="true"
                >
                  <Icon name={icon} size={18} />
                </span>
                <strong>{title}</strong>
              </span>
              <small>{description}</small>
              <span className="agent-starter-footer" aria-hidden="true">
                <span>{prompt}</span>
                <Icon name="arrow" size={14} />
              </span>
            </button>
          );
        })}
      </div>
      {cards.length > batchSize && (
        <footer className="agent-starters-controls">
          <button
            type="button"
            className="agent-dock-link"
            onClick={() => setBatch(pickBatch(cards, batch))}
          >
            <Icon name="refresh" size={14} />
            换一批
          </button>
        </footer>
      )}
    </section>
  );
}
