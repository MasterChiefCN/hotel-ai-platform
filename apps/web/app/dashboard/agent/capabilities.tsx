'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AgentTaskView } from '../../../../../packages/contracts/src/agent';
import type { ExperienceView } from '../../../../../packages/contracts/src/agent-capabilities';
import Modal from '../../modal';
import { downloadMaterial } from '../../../../../packages/client/src/download';

export function TaskProgress({ task }: { task: AgentTaskView }) {
  const [error, setError] = useState('');
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {task.plan && (
        <details className="agent-task-plan" open>
          <summary>
            任务计划 · {task.plan.items.filter((i) => i.status === 'DONE').length}/
            {task.plan.items.length} 已完成
          </summary>
          <p>{task.plan.goal}</p>
          <ol>
            {task.plan.items.map((item) => (
              <li key={item.id}>
                <span>
                  {item.status === 'DONE' ? '✓' : item.status === 'DOING' ? '进行中' : '待完成'}
                </span>{' '}
                {item.title}
                <small>{item.criterion}</small>
              </li>
            ))}
          </ol>
          {!!task.plan.missingInputs.length && <p>待补充：{task.plan.missingInputs.join('；')}</p>}
        </details>
      )}
      {!!task.otaResults?.length && (
        <div className="agent-ota-results" aria-label="OTA业务成果">
          {task.otaResults.map((r) => (
            <article key={r.id}>
              <strong>{r.title}</strong>
              <span>
                {r.status === 'SUCCEEDED' ? '已完成' : r.status === 'FAILED' ? '未完成' : '处理中'}
              </span>
              <Link href={`/dashboard/ota?creation=${r.creationId}&version=${r.revisionId}`}>
                查看并继续编辑
              </Link>
              {r.materialId && (
                <button
                  className="text-link"
                  onClick={() => {
                    setError('');
                    void downloadMaterial(r.materialId!, r.title).catch((e) =>
                      setError(messageOf(e)),
                    );
                  }}
                >
                  下载长图
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}

export function SaveExperience({
  taskId,
  messageId,
  content,
}: {
  taskId: string;
  messageId: string;
  content: string;
}) {
  const [open, setOpen] = useState(false),
    [title, setTitle] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-link"
        disabled={saved}
        onClick={() => {
          setTitle(
            content
              .replace(/[#*`]/g, '')
              .split('\n')
              .find((v) => v.trim())
              ?.slice(0, 100) ?? '可复用方案',
          );
          setError('');
          setOpen(true);
        }}
      >
        {saved ? '已保存' : '保存为经验'}
      </button>
      {open && (
        <Modal title="保存可复用经验" busy={busy} onClose={() => setOpen(false)}>
          <h2>保存可复用经验</h2>
          <p>保存这条回复，之后可检索复用。历史活动和价格仍需重新核实。</p>
          {error && <p role="alert">{error}</p>}
          <form
            className="generation-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              void api('/agent/experiences', 'POST', { taskId, sourceMessageId: messageId, title })
                .then(() => {
                  setSaved(true);
                  setOpen(false);
                })
                .catch((e) => setError(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              经验名称
              <input
                value={title}
                maxLength={100}
                required
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy || !title.trim()}>
              保存经验
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}

export function ExperienceManager() {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<{ items: ExperienceView[]; total: number }>(),
    [page, setPage] = useState(1),
    [edit, setEdit] = useState<ExperienceView>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function load(p = page) {
    const v = await api<{ items: ExperienceView[]; total: number }>('/agent/experiences?page=' + p);
    setData(v);
    setPage(p);
  }
  async function remove(row: ExperienceView) {
    setBusy(true);
    setError('');
    try {
      await api('/agent/experiences/' + row.id, 'DELETE', { revision: row.revision });
      await load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="text-link"
        onClick={() => {
          setOpen(true);
          setError('');
          void load().catch((e) => setError(messageOf(e)));
        }}
      >
        已保存经验
      </button>
      {open && (
        <Modal
          title="已保存经验"
          busy={busy}
          onClose={() => {
            setOpen(false);
            setEdit(undefined);
          }}
        >
          <h2>已保存经验</h2>
          {error && <p role="alert">{error}</p>}
          {edit ? (
            <form
              className="generation-form"
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                setError('');
                void api('/agent/experiences/' + edit.id, 'PATCH', {
                  revision: edit.revision,
                  title: edit.title,
                  content: edit.content,
                })
                  .then(async () => {
                    setEdit(undefined);
                    await load();
                  })
                  .catch((e) => setError(messageOf(e)))
                  .finally(() => setBusy(false));
              }}
            >
              <label>
                经验名称
                <input
                  value={edit.title}
                  maxLength={100}
                  required
                  onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                />
              </label>
              <label>
                内容
                <textarea
                  aria-label="内容"
                  rows={12}
                  value={edit.content}
                  maxLength={20000}
                  required
                  onChange={(e) => setEdit({ ...edit, content: e.target.value })}
                />
              </label>
              <p>保存修改后，将按当前酒店资料版本重新确认这条经验。</p>
              <div className="material-actions">
                <button className="primary" disabled={busy}>
                  保存修改
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => setEdit(undefined)}
                >
                  返回
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="agent-experiences">
                {data?.items.map((row) => (
                  <article key={row.id}>
                    <strong>{row.title}</strong>
                    <small>
                      {new Date(row.updatedAt).toLocaleString('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                      })}{' '}
                      · {row.valid ? '可用于检索' : '资料或来源已变化，检索已停用'}
                    </small>
                    <p>{row.content}</p>
                    <div>
                      <button className="text-link" disabled={busy} onClick={() => setEdit(row)}>
                        编辑
                      </button>
                      <button
                        className="text-link"
                        disabled={busy}
                        onClick={() => void remove(row)}
                      >
                        删除
                      </button>
                    </div>
                  </article>
                ))}
                {data?.total === 0 && <p>在回复下点击“保存为经验”，即可在后续任务中检索复用。</p>}
              </div>
              <div className="material-actions">
                <button
                  className="outline"
                  disabled={busy || page <= 1}
                  onClick={() => void load(page - 1).catch((e) => setError(messageOf(e)))}
                >
                  上一页
                </button>
                <span>
                  第 {page} 页 · 共 {data?.total ?? 0} 条
                </span>
                <button
                  className="outline"
                  disabled={busy || page * 20 >= (data?.total ?? 0)}
                  onClick={() => void load(page + 1).catch((e) => setError(messageOf(e)))}
                >
                  下一页
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
