export function Brand({ subtitle = '管理后台' }: { subtitle?: string }) {
  return (
    <div className="brand">
      <span className="brand-mark">
        <svg
          width="28"
          height="33"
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
        <small>{subtitle}</small>
      </span>
    </div>
  );
}
