'use client';
import './memory-editor.css';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AgentMemoryView } from '../../../../../packages/contracts/src/agent';
import { ErrorNotice } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { asReference } from '../../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
export default function MemoryEditor({
  value: initialValue,
  onClose,
  onSaved,
}: {
  value: AgentMemoryView;
  onClose(): void;
  onSaved(v: AgentMemoryView): void;
}) {
  // 编辑期间固定字段和版本，后台刷新不能给旧输入换上新版本号。
  const [value] = useState(initialValue);
  const [groups, setGroups] = useState(['', '', '']);
  const [extra, setExtra] = useState(value.facts),
    [preferences, setPreferences] = useState(value.preferences.join('\n')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const names = ['酒店名称与位置', '酒店定位与特色', '主要客群'];
  const [logoId, setLogoId] = useState(value.logoMaterialId),
    [logo, setLogo] = useState<SelectedReference[]>([]),
    [logoLoading, setLogoLoading] = useState(!!value.logoMaterialId),
    [uploading, setUploading] = useState(false),
    [logoUnavailable, setLogoUnavailable] = useState(false);
  useEffect(() => {
    if (!value.logoMaterialId) return;
    let alive = true;
    void api<MaterialView>('/materials/' + value.logoMaterialId)
      .then((m) => {
        if (!alive) return;
        if (m.state === 'READY') setLogo([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
        else setLogoUnavailable(true);
      })
      .catch(() => {
        if (alive) setLogoUnavailable(true);
      })
      .finally(() => {
        if (alive) setLogoLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [value.logoMaterialId]);
  async function save(clear = false) {
    if (busy || uploading || logoLoading) return;
    setBusy(true);
    setError('');
    try {
      const facts = clear
        ? ''
        : [...groups.map((v, i) => (v.trim() ? names[i] + '：' + v.trim() : '')), extra.trim()]
            .filter(Boolean)
            .join('\n');
      const next = await api<AgentMemoryView>('/agent/memory', 'PATCH', {
        ...value,
        facts,
        logoMaterialId: clear ? null : logoId,
        preferences: clear
          ? []
          : preferences
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
        onboardingDismissed: true,
      });
      onSaved(next);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="酒店资料与偏好"
      onClose={onClose}
      busy={busy || uploading}
      className="agent-memory-modal"
    >
      <h2>酒店资料与偏好</h2>
      <p className="muted">
        酒店资料和创作偏好由智能助手与运营策划共用，在任一页面修改都会同步生效。所有项目均可留空。
      </p>
      {error && <ErrorNotice message={error} />}
      <section className="agent-logo-editor" aria-label="酒店 Logo 设置">
        <ReferencePicker
          label="酒店 Logo"
          compact
          replaceSingle
          value={logo}
          maximum={1}
          disabled={busy || logoLoading}
          onBusyChange={setUploading}
          onChange={(next) => {
            setLogo(next);
            setLogoId(next[0]?.id ?? null);
            setLogoUnavailable(false);
          }}
        />
        <p className="muted">建议使用透明 PNG。宣传图片会参考真实 Logo；移除关联不会删除素材。</p>
        {logoLoading && <p role="status">正在加载 Logo…</p>}
        {logoUnavailable && (
          <p role="alert">
            已保存的 Logo 不可用，请更换或
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setLogoId(null);
                setLogoUnavailable(false);
              }}
            >
              移除关联
            </button>
            。
          </p>
        )}
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>酒店资料</h3>
        {names.map((name, i) => (
          <label key={name}>
            {name}
            <textarea
              rows={2}
              maxLength={600}
              value={groups[i]}
              placeholder={
                [
                  '酒店名称、所在城市或区域',
                  '酒店类型、已确认的特色与服务',
                  '亲子家庭、商务客或周末度假客',
                ][i]
              }
              onChange={(e) => setGroups(groups.map((v, n) => (n === i ? e.target.value : v)))}
            />
          </label>
        ))}
        <label>
          已有资料与其他信息
          <textarea
            rows={4}
            maxLength={1600}
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
        </label>
        <h3>创作偏好</h3>
        <label>
          品牌语气、常用风格或禁用词，每行一项
          <textarea
            rows={4}
            maxLength={2400}
            value={preferences}
            placeholder="自然可信，不夸张宣传"
            onChange={(e) => setPreferences(e.target.value)}
          />
        </label>
        <div className="agent-actions">
          <button className="primary" disabled={busy || uploading || logoLoading}>
            保存资料
          </button>
          <button
            type="button"
            className="text-button danger"
            disabled={busy || uploading || logoLoading}
            onClick={() => void save(true)}
          >
            清空长期资料与偏好
          </button>
        </div>
      </form>
    </Modal>
  );
}
