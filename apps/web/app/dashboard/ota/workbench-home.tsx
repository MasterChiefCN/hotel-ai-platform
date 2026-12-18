'use client';
import {
  otaScenes,
  type OtaCatalog,
  type OtaPage as HistoryPage,
  type OtaScene,
} from '../../../../../packages/contracts/src/ota';
import { Icon, date } from '../../ui';
import { SCENE_META } from './helpers';
import { OtaInformationPreview } from './information';

export default function OtaWorkbenchHome({
  catalog,
  records,
  busy,
  isGuest = false,
  onRequireAuth,
  onNavigate,
  onOpenRecord,
}: {
  catalog: OtaCatalog;
  records?: HistoryPage;
  busy: boolean;
  isGuest?: boolean;
  onRequireAuth?: () => void;
  onNavigate(next: 'history' | OtaScene): void;
  onOpenRecord(id: string): void;
}) {
  return (
    <div className="ota-home-grid">
      <div>
        <div className="ota-section-heading">
          <h2>运营工具</h2>
          <span className="ota-section-sub">选择场景进入双栏工作台</span>
        </div>
        <div className="ota-tools">
          {otaScenes.map((s) => {
            const template = catalog.templates.find((t) => t.scene === s.id);
            const meta = SCENE_META[s.id];
            return (
              <button
                type="button"
                className="ota-tool"
                data-scene={s.id}
                key={s.id}
                disabled={!template || busy}
                onClick={() => onNavigate(s.id)}
              >
                <div className="ota-tool-body">
                  <h2>{template?.config.name ?? s.name}</h2>
                  <p>{s.description}</p>
                  {template && <span className="ota-tool-note">{meta.feeNote}</span>}
                  <span className="ota-tool-action">
                    {template ? '进入工具' : '暂未开放'}
                    {template && <Icon name="arrow" size={14} />}
                  </span>
                </div>
                <span className="ota-tool-tag">{meta.tags}</span>
                <span className="ota-tool-art" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="ota-home-lower">
        <OtaInformationPreview />

        <section className="panel ota-recent-card" aria-label="最近运营记录">
          <div className="ota-recent-header">
            <h2>最近运营记录</h2>
            <button
              type="button"
              className="text-button"
              onClick={() => (isGuest && onRequireAuth ? onRequireAuth() : onNavigate('history'))}
            >
              {isGuest ? '登录后查看' : '全部记录'} <Icon name="arrow" size={14} />
            </button>
          </div>
          {isGuest ? (
            <div className="ota-information-empty">
              <p>登录后可保存差评回复、客诉处理与房型详情页的多版本记录。</p>
            </div>
          ) : records?.items.length ? (
            <div className="ota-recent-list">
              {records.items.slice(0, 5).map((r) => {
                const meta = SCENE_META[r.scene];
                return (
                  <button
                    type="button"
                    className="ota-recent"
                    key={r.id}
                    disabled={busy}
                    onClick={() => onOpenRecord(r.id)}
                  >
                    <div className="ota-recent-main">
                      <div className="ota-recent-badges">
                        <span className={`ota-scene-badge ${meta.badgeClass}`}>{meta.short}</span>
                        <span className="ota-recent-meta">
                          {r.versionCount} 个版本 · {date(r.updatedAt)}
                        </span>
                      </div>
                      <span className="ota-recent-title">{r.title}</span>
                    </div>
                    <span className="ota-recent-go">
                      继续 <Icon name="arrow" size={14} />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="ota-information-empty">还没有记录，从上方选择一个工具开始。</p>
          )}
        </section>
      </div>
    </div>
  );
}
