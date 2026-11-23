import Link from 'next/link';
import { displayCredits } from '../../../packages/contracts/src/credits';
import type { ReactNode } from 'react';

const paths = {
  plus: 'M12 5v14M5 12h14',
  up: 'M12 20V4m-6 6 6-6 6 6',
  down: 'M12 4v16m-6-6 6 6 6-6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  panel: 'M3 4h18v16H3zM15 4v16',
  globe: 'M3 12h18M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c5 5 5 13 0 18-5-5-5-13 0-18Z',
  copy: 'M8 8h13v13H8zM16 8V3H3v13h5',
  stop: 'M6 6h12v12H6z',
  edit: 'm4 16-1 5 5-1L21 7l-5-5L4 16Zm10-12 5 5',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M16 3a4 4 0 0 1 0 8',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  external: 'M6 18 18 6M6 6h12v12',
  chart: 'M5 20V10m7 10V4m7 16v-7',
  document:
    'M8 8h8M8 12h8M8 16h5M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  card: 'M3 8h18M7 16h4M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  settings:
    'M9.85 4.5 10.61 2.1h2.78l.76 2.4 1.63.68 2.24-1.17 1.97 1.97-1.17 2.24.68 1.63 2.4.76v2.78l-2.4.76-.68 1.63 1.17 2.24-1.97 1.97-2.24-1.17-1.63.68-.76 2.4h-2.78l-.76-2.4-1.63-.68-2.24 1.17-1.97-1.97 1.17-2.24-.68-1.63-2.4-.76v-2.78l2.4-.76.68-1.63-1.17-2.24 1.97-1.97 2.24 1.17Z M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  speaker: 'M4 9h4l9-5v16l-9-5H4V9Zm4 6 2 6h3l-2-5M21 8a8 8 0 0 1 0 8',
  image: 'M3 3h18v18H3zM3 17l6-7 12 11M17 7h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  folderPlus:
    'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM12 10v7m-3.5-3.5h7',
  trash: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  flipCamera: 'M20 7a9 9 0 0 0-15-1L3 9m0-5v5h5M4 17a9 9 0 0 0 15 1l2-3m0 5v-5h-5',
  bulb: 'M9 18h6m-5 3h4M8 14a7 7 0 1 1 8 0c-1 1-1 2-1 2H9s0-1-1-2Z',
  check: 'm5 12 4 4L19 6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'm6 6 12 12M6 18 18 6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  eyeOff:
    'M3 3l18 18M9.88 9.88a3 3 0 0 0 4.24 4.24M9.36 5.36A10.8 10.8 0 0 1 12 5c6 0 10 7 10 7a17.4 17.4 0 0 1-3.36 4.24M6.61 6.61A17.4 17.4 0 0 0 2 12s4 7 10 7a10.4 10.4 0 0 0 5.39-1.61',
  info: 'M12 11v6m0-10v.01M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z',
  logout: 'M9 4H4v16h5m4-13 5 5-5 5m-5-5h13',
  refresh: 'M20 8a9 9 0 1 0 0 9M20 3v5h-5',
  history: 'M3 11a9 9 0 1 1 2.6 7M3 4v7h7M12 7v5l3 2',
  search: 'M21 21l-5-5M18 10a8 8 0 1 0-16 0 8 8 0 0 0 16 0',
  laptop: 'M4 4h16v13H4zM2 21h20',
  mobile: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm5 16h.01',
  shield: 'M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3Z',
  mail: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm0 2 8 5 8-5',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
} as const;
export function Icon({
  name,
  size = 20,
  className = '',
}: {
  name: keyof typeof paths;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function BrandMark({ size = 38, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={(size * 36) / 42}
      height={size}
      viewBox="0 0 36 42"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
      className={className}
    >
      <path d="M3 39V13L15 6v33H3Zm12 0V6l12-4v37H15Zm12 0V11l7 4v24h-7Z" />
    </svg>
  );
}
export function Brand({ linked = true }: { linked?: boolean } = {}) {
  if (!linked) {
    return (
      <div className="brand brand-static" aria-hidden="true">
        <BrandMark />
        <span>智宿AI</span>
      </div>
    );
  }
  return (
    <Link href="/" className="brand" aria-label="智宿AI 首页">
      <BrandMark />
      <span>智宿AI</span>
    </Link>
  );
}
export function Geometry({ variant = 'hero' }: { variant?: 'hero' | 'visual' }) {
  return (
    <svg
      className={`geometry geometry-${variant}`}
      viewBox="0 0 560 430"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={`plane-${variant}`}
          x1="170"
          y1="80"
          x2="430"
          y2="330"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ecece9" stopOpacity=".75" />
          <stop offset="1" stopColor="#fafaf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      {
        <>
          <g stroke="#d0d0cb" strokeWidth="1">
            <path d="m20 338 515-76M28 365l510 14" />
            <path d="M199 55v344M386 48v359" strokeDasharray="3 5" />
          </g>
          <path
            d="m142 314 0-174L425 5v357L142 314Z"
            fill={`url(#plane-${variant})`}
            stroke="#343434"
            strokeWidth="1.2"
          />
          <path
            d="M210 107v261m0-326 174 91v245l-174-49V42Z"
            stroke="#a5a5a0"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
          <path d="M284 72v290" stroke="#a5a5a0" strokeWidth="1" />
          <path d="m51 317 448-155" stroke="#2563eb" strokeWidth="1.3" />
          {variant === 'visual' && (
            <g stroke="#727272" strokeWidth="1.4">
              <path d="m309 165 81-35v117l-81-8V165Z" />
              <path d="m314 229 27-49 43 62" />
              <circle cx="370" cy="166" r="8" />
            </g>
          )}
        </>
      }
    </svg>
  );
}
export function ComingBadge() {
  return <span className="badge">即将推出</span>;
}
export function FeatureCards({ dashboard = false }: { dashboard?: boolean }) {
  return (
    <div className="feature-grid">
      {[
        {
          title: '智能助手',
          name: 'bulb' as const,
          slug: 'agent',
          text: '结合酒店资料，完成文案、方案与图片创作。',
        },
        {
          title: '视图工厂',
          name: 'image' as const,
          slug: 'visual-factory',
          text: '探索酒店场景下的 AI 视觉创作。',
        },
      ].map((feature) => (
        <Link
          key={feature.slug}
          href={`/dashboard/${feature.slug}`}
          className={`feature-card ${dashboard ? 'compact' : ''}`}
        >
          <span className="feature-icon">
            <Icon name={feature.name} size={30} />
          </span>
          <div>
            <div className="feature-title">
              <h3>{feature.title}</h3>
            </div>
            <p>{feature.text}</p>
          </div>
          <Icon name="arrow" className="feature-arrow" />
        </Link>
      ))}
    </div>
  );
}
export function PageHeading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
export function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="error-notice">
      <span>{message}</span>
      {retry && (
        <button className="text-button" onClick={retry}>
          重试 <Icon name="refresh" size={15} />
        </button>
      )}
    </div>
  );
}
export function Skeleton({ label = '正在加载…' }: { label?: string }) {
  return (
    <div className="skeleton-group" role="status" aria-label={label}>
      <div className="skeleton" />
      <div className="skeleton" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
export const number = displayCredits;
export const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
