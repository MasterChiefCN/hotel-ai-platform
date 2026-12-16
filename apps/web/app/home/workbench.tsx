'use client';

import Link from 'next/link';
import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { usePublicSession } from '../chrome';
import { Icon } from '../ui';
import { HomeAccessForm } from './access';
import { RibbonArtwork, ArtworkPalette } from './ribbon';

const slides = [
  {
    id: 'agent',
    tab: '智能助手',
    heading: ['智能运营', '一站搞定'],
    description: '从活动策划到推广文案，AI 帮你写。',
    href: '/dashboard/agent',
  },
  {
    id: 'visual',
    tab: '视图工厂',
    heading: ['实拍精修', '一键出图'],
    description: '批量精修实拍图，制作酒店营销海报。',
    href: '/dashboard/visual-factory',
  },
  {
    id: 'ota',
    tab: 'OTA 运营',
    heading: ['OTA 运营', '从容应对'],
    description: '起草评价回复、整理申诉材料和详情页。',
    href: '/dashboard/ota',
  },
] as const;

const slideInterval = 1500;

export function HomeHero() {
  const { user, options } = usePublicSession();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [artReady, setArtReady] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const slide = slides[active]!;
  const guest = !user && options?.guestModeEnabled;
  const rotating =
    (active !== 0 || artReady) && !paused && !hovered && !keyboard && !reduced && !hidden;

  useEffect(() => {
    // The first slide uses the assistant tiles and the silk from the OTA image.
    // Start both its entrance and its rotation interval after the images decode.
    let cancelled = false;
    const images = ['agent', 'ota'].map(async (id) => {
      const layer = document.getElementById('art-' + id);
      if (layer && 'decode' in layer && typeof layer.decode === 'function') {
        return layer.decode();
      }
      const image = new Image();
      image.src = '/home/' + id + '.webp';
      return image.decode();
    });
    void Promise.allSettled(images).then(() => {
      if (!cancelled) setArtReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => setReduced(media.matches);
    const visibility = () => setHidden(document.hidden);
    motion();
    visibility();
    media.addEventListener('change', motion);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      media.removeEventListener('change', motion);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setTimeout(
      () => setActive((index) => (index + 1) % slides.length),
      slideInterval,
    );
    return () => window.clearTimeout(timer);
  }, [active, rotating]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const key = event.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    event.preventDefault();
    const next = (index + (key === 'ArrowRight' ? 1 : slides.length - 1)) % slides.length;
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <section
      className="hero home-hero"
      aria-label="智宿AI 酒店运营工作台"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') setHovered(false);
      }}
      onFocus={(event) =>
        setKeyboard(
          Boolean(event.target.closest('.home-access')) ||
            (event.target.matches(':focus-visible') &&
              !event.target.classList.contains('home-play')),
        )
      }
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setKeyboard(false);
      }}
    >
      <div className="home-hero-art" data-ready={artReady && !hidden} aria-hidden="true">
        <ArtworkPalette />
        {slides.map((item, index) => (
          <div
            key={item.id}
            className={'home-hero-visual is-' + item.id + (active === index ? ' is-active' : '')}
          >
            <RibbonArtwork id={item.id} />
          </div>
        ))}
      </div>

      <div className="home-hero-grid">
        <div className="home-hero-copy">
          {slides.map((item, index) => (
            <div
              key={item.id}
              role="tabpanel"
              aria-labelledby={'home-tab-' + item.id}
              id={'home-panel-' + item.id}
              hidden={index !== active}
            >
              {index === active && (
                <>
                  <h1>
                    {slide.heading[0]}
                    <br />
                    <span>{slide.heading[1]}</span>
                  </h1>
                  <p>{slide.description}</p>
                </>
              )}
            </div>
          ))}
          <div className="home-hero-controls">
            <div className="home-tabs" role="tablist" aria-label="核心能力">
              {slides.map((item, index) => (
                <button
                  key={item.id}
                  id={'home-tab-' + item.id}
                  type="button"
                  role="tab"
                  aria-selected={active === index}
                  aria-controls={'home-panel-' + item.id}
                  tabIndex={active === index ? 0 : -1}
                  ref={(el) => {
                    tabs.current[index] = el;
                  }}
                  onClick={() => setActive(index)}
                  onKeyDown={(event) => moveTab(event, index)}
                >
                  {item.tab}
                </button>
              ))}
            </div>
            {!reduced && (
              <button
                type="button"
                className="icon-button home-play"
                aria-label={paused ? '恢复自动轮播' : '暂停自动轮播'}
                title={paused ? '恢复自动轮播' : '暂停自动轮播'}
                onClick={() => setPaused((value) => !value)}
              >
                <Icon name={paused ? 'play' : 'pause'} size={15} />
              </button>
            )}
          </div>
        </div>

        <aside className="home-access" id="home-access">
          {user ? (
            <>
              <h2>你的运营工作台</h2>
              <Link className="button full-width" href={slide.href}>
                进入控制台 <Icon name="arrow" size={17} />
              </Link>
            </>
          ) : (
            <>
              <Suspense fallback={<p className="home-auth-loading">正在准备账号入口…</p>}>
                <HomeAccessForm target={slide.href} />
              </Suspense>
              {guest && (
                <Link href={slide.href} className="home-guest">
                  游客体验 <Icon name="arrow" size={15} />
                </Link>
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
