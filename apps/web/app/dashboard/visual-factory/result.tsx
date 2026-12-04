'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { videoWorkspaceHref } from './paths';
import { api, messageOf } from '../../../../../packages/client/src';
import type { AssetDownloadView } from '../../../../../packages/contracts/src/generation';
import type { VisualRevisionView } from '../../../../../packages/contracts/src/visual-factory';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';
import {
  generationStatus,
  generationFailureMessage,
} from '../../../../../packages/contracts/src/generation';
import { BrandMark, ErrorNotice } from '../../ui';
import Modal from '../../modal';
import DownloadImageButton from '../../download-image-button';
import { downloadMaterial } from '../../../../../packages/client/src/download';

export default function VisualResult({
  revision,
  onRefine,
  onRetry,
  disabled,
}: {
  revision?: VisualRevisionView;
  onRefine(): void;
  onRetry(): void;
  disabled: boolean;
}) {
  const [result, setResult] = useState(''),
    [original, setOriginal] = useState(''),
    [mode, setMode] = useState('current');
  const [error, setError] = useState(''),
    [reload, setReload] = useState(0),
    [split, setSplit] = useState(50),
    [ratio, setRatio] = useState(''),
    [zoom, setZoom] = useState(false),
    [elapsed, setElapsed] = useState(0);
  const asset = revision?.generation.assets.find((a) => a.available !== false);
  const reference = revision?.generation.references[0];
  useEffect(() => {
    let alive = true;
    setResult('');
    setOriginal('');
    setError('');
    setRatio('');
    setZoom(false);
    setMode('current');
    async function load(id: string) {
      const [m, d] = await Promise.all([
        api<MaterialView>('/materials/' + id),
        api<AssetDownloadView>('/materials/' + id + '/download'),
      ]);
      return { m, url: d.url };
    }
    void (async () => {
      const a = asset ? await load(asset.id) : null;
      if (alive && a) setResult(a.url);
      const b = reference?.available ? await load(reference.id) : null;
      if (alive && b) setOriginal(b.url);
      if (alive && a?.m.width && a.m.height && b?.m.width && b.m.height)
        setRatio(
          Math.abs(a.m.width / a.m.height - b.m.width / b.m.height) < 0.01 ? 'same' : 'different',
        );
    })().catch((e) => {
      if (alive) setError(messageOf(e));
    });
    return () => {
      alive = false;
    };
  }, [asset?.id, reference?.id, reference?.available, reload]);
  const status = revision?.generation.status;
  const waiting = status === 'PENDING' || status === 'RUNNING';
  const shown = mode === 'original' ? original : result;
  const waited =
    elapsed < 60 ? elapsed + ' 秒' : Math.floor(elapsed / 60) + ' 分 ' + (elapsed % 60) + ' 秒';
  useEffect(() => {
    const created = revision?.generation.createdAt;
    if (!created || !waiting) return;
    const from = Date.parse(created);
    const tick = () => setElapsed(Math.max(0, Math.round((Date.now() - from) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [revision?.generation.createdAt, waiting]);
  return (
    <section className="panel vf-result" aria-label="生成结果">
      <div className="vf-section-heading vf-canvas-heading">
        <div className="vf-canvas-title">
          <h2>生成结果</h2>
          {status && (
            <span className={'vf-status vf-status-' + status}>{generationStatus[status]}</span>
          )}
        </div>
        {result && (
          <div className="vf-compare-toolbar">
            <button
              type="button"
              className="text-link"
              aria-pressed={mode === 'current'}
              onClick={() => setMode('current')}
            >
              当前版本
            </button>
            {original && (
              <button
                type="button"
                className="text-link"
                aria-pressed={mode === 'original'}
                onClick={() => setMode('original')}
              >
                参考原图
              </button>
            )}
            {original && (
              <button
                type="button"
                className="text-link"
                aria-pressed={mode === 'split'}
                onClick={() => setMode('split')}
              >
                滑块对比
              </button>
            )}
          </div>
        )}
      </div>
      {error && <ErrorNotice message={error} retry={() => setReload((v) => v + 1)} />}
      {waiting ? (
        <div className="vf-result-empty" role="status">
          <span className="vf-spinner" />
          <h3>
            {generationStatus[status]}
            <span aria-hidden="true"> · 已等待 {waited}</span>
          </h3>
          <p>正在生成，好了会自动显示在这里，不用刷新页面。</p>
          <p>也可以先去忙别的：这张图会存进创作记录，本页的积分余额结算后会自动更新。</p>
        </div>
      ) : status === 'UNKNOWN' ? (
        <div className="vf-result-empty" role="status">
          <h3>等待核对</h3>
          <p>原请求的结果尚未确认，请保留此记录，避免重复提交。</p>
          <small>请求编号：{revision?.generation.id}</small>
        </div>
      ) : status === 'FAILED' ? (
        <div className="vf-result-empty">
          <h3>生成失败</h3>
          <p>{generationFailureMessage(revision?.generation.errorCode ?? null)}</p>
          <button type="button" disabled={disabled} onClick={onRetry}>
            重试生成
          </button>
        </div>
      ) : revision && !asset ? (
        <div className="vf-result-empty">
          <BrandMark size={56} className="vf-empty-image" />
          <h3>素材已删除或不可用</h3>
          <p>创作记录仍保留，可重新选择参考图开始新的创作。</p>
        </div>
      ) : result ? (
        <>
          <div className="vf-image-stage">
            <button
              type="button"
              className="vf-zoom-trigger"
              onClick={() => setZoom(true)}
              aria-label="放大查看图片"
            >
              <img
                className="vf-output-image"
                src={shown}
                alt={mode === 'original' ? '参考原图' : '本次生成的图片'}
                referrerPolicy="no-referrer"
              />
            </button>
            {mode === 'split' && (
              <div
                className="vf-split-overlay"
                style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}
              >
                <img src={original} alt="" referrerPolicy="no-referrer" />
              </div>
            )}
            {mode === 'split' && (
              <span className="vf-split-line" style={{ left: split + '%' }} aria-hidden="true" />
            )}
          </div>
          {mode === 'split' && ratio === 'different' && (
            <p className="muted vf-ratio-note">
              两张图比例不同，参考图按比例居中缩放显示；滑块适合看整体效果，不适合逐处对照。
            </p>
          )}
          {mode === 'split' && (
            <label className="vf-range-label">
              拖动对比原图与当前版本
              <input
                type="range"
                min={0}
                max={100}
                value={split}
                aria-label="原图对比位置"
                onChange={(e) => setSplit(Number(e.target.value))}
              />
            </label>
          )}
          {zoom && (
            <Modal title="图片大图" className="vf-zoom" onClose={() => setZoom(false)}>
              <img src={shown} alt="图片大图" referrerPolicy="no-referrer" />
            </Modal>
          )}
          <div className="vf-result-actions">
            <button type="button" className="vf-refine-btn" disabled={disabled} onClick={onRefine}>
              继续调整 <span aria-hidden>→</span>
            </button>
            <DownloadImageButton
              className="outline button vf-download-btn"
              disabled={!asset}
              download={() => downloadMaterial(asset!.id)}
            />
            {asset && (
              <Link
                className="outline button"
                href={videoWorkspaceHref({ tool: 'prompt', material: asset.id })}
              >
                生成视频
              </Link>
            )}
            <Link href="/dashboard/materials" className="text-link vf-materials-link">
              已保存至素材库
            </Link>
          </div>
        </>
      ) : (
        <div className="vf-result-empty">
          <span className="vf-empty-emblem" aria-hidden="true">
            <BrandMark size={56} className="vf-empty-image" />
          </span>
          <h3>{revision ? '正在读取图片' : '在这里看到你的创作'}</h3>
          <p>选择场景、提供素材与要求，开始生成图片。</p>
          {!revision && (
            <div className="vf-empty-steps" aria-hidden="true">
              <span>
                <strong>01</strong> 上传实景或参考素材
              </span>
              <span>
                <strong>02</strong> 选择所需功能与比例
              </span>
              <span>
                <strong>03</strong> 生成高清成图并对比微调
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
