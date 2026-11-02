'use client';
import { useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AgentMemoryView } from '../../../../../packages/contracts/src/agent';
import { ErrorNotice } from '../../ui';
import Modal from '../../modal';
export default function MemoryEditor({
  value,
  onClose,
  onSaved,
}: {
  value: AgentMemoryView;
  onClose(): void;
  onSaved(v: AgentMemoryView): void;
}) {
  const [groups, setGroups] = useState(['', '', '']);
  const [extra, setExtra] = useState(value.facts),
    [preferences, setPreferences] = useState(value.preferences.join('\n')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const names = ['酒店名称与位置', '酒店定位与特色', '主要客群'];
  async function save(clear = false) {
    if (busy) return;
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
    <Modal title="酒店资料与偏好" onClose={onClose} busy={busy} className="agent-memory-modal">
      <h2>酒店资料与偏好</h2>
      <p className="muted">
        告诉助手酒店的位置、特色和客群，仅在智能助手中使用。所有项目均可留空。
      </p>
      {error && <ErrorNotice message={error} />}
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
          <button className="primary" disabled={busy}>
            保存资料
          </button>
          <button
            type="button"
            className="text-button danger"
            disabled={busy}
            onClick={() => void save(true)}
          >
            清空长期资料与偏好
          </button>
        </div>
      </form>
    </Modal>
  );
}
