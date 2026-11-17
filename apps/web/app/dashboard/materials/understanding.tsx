'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, messageOf } from '../../../../../packages/client/src';
import type { UnderstandingView } from '../../../../../packages/contracts/src/agent-capabilities';
import Modal from '../../modal';

export default function MaterialUnderstanding({
  materialId,
  name,
}: {
  materialId: string;
  name: string;
}) {
  const router = useRouter();
  const analysisKey = useRef<string | null>(null);
  const [open, setOpen] = useState(false),
    [description, setDescription] = useState(''),
    [tags, setTags] = useState(''),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function load() {
    setOpen(true);
    setBusy(true);
    setError('');
    try {
      const v = await api<UnderstandingView | null>(`/agent/materials/${materialId}/understanding`);
      setDescription(v?.description ?? '');
      setTags(v?.tags.join('、') ?? '');
      setRevision(v?.revision ?? 0);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function analyze() {
    setBusy(true);
    setError('');
    try {
      analysisKey.current ??= crypto.randomUUID();
      const result = await api<{ id: string }>('/agent/tasks', 'POST', {
        idempotencyKey: analysisKey.current,
        message: '请识别这张素材，保存可检索的场景描述和标签。只做素材识别，不生成或修改图片。',
        materialIds: [materialId],
        webSearch: false,
      });
      router.push('/dashboard/agent?task=' + result.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="text-link" onClick={() => void load()}>
        描述与标签
      </button>
      {open && (
        <Modal title="素材描述与标签" busy={busy} onClose={() => setOpen(false)}>
          <h2>{name}</h2>
          {error && <p role="alert">{error}</p>}
          <form
            className="generation-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              void api(`/agent/materials/${materialId}/understanding`, 'PATCH', {
                revision,
                description,
                tags: tags
                  .split(/[、,，\n]/)
                  .map((t) => t.trim())
                  .filter(Boolean),
              })
                .then(() => setOpen(false))
                .catch((e) => setError(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              内容描述
              <textarea
                aria-label="内容描述"
                rows={5}
                value={description}
                maxLength={2000}
                required
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label>
              标签（顿号或逗号分隔）
              <input value={tags} required onChange={(e) => setTags(e.target.value)} />
            </label>
            <p>手工编辑免费。AI识图将交给智能助手处理，按原文本模型用量计费。</p>
            <div className="material-actions">
              <button className="primary" disabled={busy}>
                保存描述
              </button>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => void analyze()}
              >
                交给助手识图
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
