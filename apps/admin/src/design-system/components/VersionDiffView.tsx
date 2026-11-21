import type { VisualConfig } from '../../../../../packages/contracts/src/visual-factory';

function diffSummary(current: VisualConfig, previous?: VisualConfig | null) {
  const rows: { field: string; before?: string; after: string; changed: boolean }[] = [
    {
      field: '卡片名称',
      before: previous?.name,
      after: current.name,
      changed: Boolean(previous && previous.name !== current.name),
    },
    {
      field: '单张价格',
      before: previous ? `${previous.creditsPerImage ?? '6.00'} 积分` : undefined,
      after: `${current.creditsPerImage ?? '6.00'} 积分`,
      changed: Boolean(
        previous && (previous.creditsPerImage ?? '6.00') !== (current.creditsPerImage ?? '6.00'),
      ),
    },
    {
      field: '批量修图',
      before: previous ? (previous.allowBatch ? '允许（最多30张）' : '关闭') : undefined,
      after: current.allowBatch ? '允许（最多30张）' : '关闭',
      changed: Boolean(previous && Boolean(previous.allowBatch) !== Boolean(current.allowBatch)),
    },
    {
      field: '参考图方式',
      before: previous?.referenceMode,
      after:
        current.referenceMode === 'compose'
          ? '多图合成'
          : current.referenceMode === 'tableware'
            ? '菜品+餐具双口'
            : '首图基准',
      changed: Boolean(previous && previous.referenceMode !== current.referenceMode),
    },
    {
      field: '可选要求数量',
      before: previous ? `${previous.options?.length ?? 0} 项` : undefined,
      after: `${current.options?.length ?? 0} 项`,
      changed: Boolean(
        previous && (previous.options?.length ?? 0) !== (current.options?.length ?? 0),
      ),
    },
    {
      field: '提示词长度',
      before: previous ? `${previous.prompt.length} 字` : undefined,
      after: `${current.prompt.length} 字`,
      changed: Boolean(previous && previous.prompt !== current.prompt),
    },
  ];
  return rows;
}

export function VersionDiffView({
  config,
  previousConfig,
}: {
  config?: VisualConfig | null;
  previousConfig?: VisualConfig | null;
}) {
  if (!config) return <p className="settings-note">暂无版本配置数据</p>;
  const rows = diffSummary(config, previousConfig);

  return (
    <div className="version-diff-view">
      <div className="version-diff-grid">
        {rows.map((row) => (
          <div key={row.field} className={`version-diff-cell${row.changed ? ' is-changed' : ''}`}>
            <span className="version-diff-label">{row.field}</span>
            <div className="version-diff-value">
              {row.changed && row.before !== undefined ? (
                <>
                  <del>{row.before}</del>
                  <span aria-hidden="true"> → </span>
                  <strong>{row.after}</strong>
                </>
              ) : (
                <strong>{row.after}</strong>
              )}
            </div>
          </div>
        ))}
      </div>
      {config.description && (
        <div className="version-diff-block">
          <span>功能介绍</span>
          <p>{config.description}</p>
        </div>
      )}
      <div className="version-diff-block">
        <span>卡片提示词</span>
        <pre>{config.prompt}</pre>
      </div>
      <details className="version-diff-raw">
        <summary>查看原始配置快照</summary>
        <pre className="visual-published-preview">{JSON.stringify(config, null, 2)}</pre>
      </details>
    </div>
  );
}
