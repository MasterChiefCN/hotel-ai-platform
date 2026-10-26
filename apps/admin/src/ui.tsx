import type { ReactNode } from 'react';
import { Tag } from 'antd';

const paths = {
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="m3 17 6-7 12 11M17 7h.01" />
    </>
  ),
  home: <path d="m3 10 9-7 9 7v11h-6v-7H9v7H3V10Z" />,
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M18 8a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87" />
      <circle cx="9" cy="7" r="4" />
    </>
  ),
  channels: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v7c0 1.66 3.58 3 8 3s8-1.34 8-3V5M4 12v7c0 1.66 3.58 3 8 3s8-1.34 8-3v-7" />
    </>
  ),
  credits: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="M3 9h18M6 15h4" />
    </>
  ),
  speaker: (
    <>
      <path d="M4 9h4l9-5v16l-9-5H4V9Zm4 6 2 6h3l-2-5M21 8a8 8 0 0 1 0 8" />
    </>
  ),
  mail: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="m3 6 9 7 9-7" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  sparkle: (
    <path d="M12 2c1.3 6.1 3.9 8.7 10 10-6.1 1.3-8.7 3.9-10 10C10.7 15.9 8.1 13.3 2 12c6.1-1.3 8.7-3.9 10-10Z" />
  ),
  logout: (
    <>
      <path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M14 8l5 4-5 4M8 12h11" />
    </>
  ),
  menu: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16M13 9h4M13 13h4" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 17h.01" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  cube: (
    <>
      <path d="m12 2 9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5M12 12v10" />
    </>
  ),
  chart: (
    <>
      <path d="M5 20v-6M10 20V8M15 20V4M20 20V10" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 2l1 4M4 12l1 4a8 8 0 0 0 13 2" />
    </>
  ),
} as const;
export type IconName = keyof typeof paths;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ui-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <svg
          width="32"
          height="38"
          viewBox="0 0 36 42"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M3 39V13L15 6v33H3Zm12 0V6l12-4v37H15Zm12 0V11l7 4v24h-7Z" />
        </svg>
      </span>
      <span>
        <strong>智宿AI</strong>
        <small>管理后台</small>
      </span>
    </div>
  );
}
export function StatusTag({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'error';
}) {
  return (
    <Tag className={`status-tag status-${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {children}
    </Tag>
  );
}
export function PageHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
export function SectionHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions}
    </div>
  );
}
export const integer = (value: string) => BigInt(value).toLocaleString('zh-CN');
