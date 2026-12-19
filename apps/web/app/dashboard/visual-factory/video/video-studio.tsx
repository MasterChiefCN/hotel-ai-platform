'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../../../../../packages/client/src';
import { asReference } from '../../../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../../../packages/client/src/references';
import { displayCredits } from '../../../../../../packages/contracts/src/credits';
import { VIDEO_DISABLED } from '../../../../../../packages/contracts/src/billing';
import type { MaterialView } from '../../../../../../packages/contracts/src/materials';
import {
  isRoomLightingOption,
  videoRatios,
  videoShotCount,
  videoTools,
  type VideoDuration,
  type VideoRatio,
  type VideoToolId,
  type VideoToolView,
  type VideoTaskView,
} from '../../../../../../packages/contracts/src/video-tools';
import { ErrorNotice, Icon } from '../../../ui';
import ReferencePicker from '../../reference-picker';
import { useDashboard } from '../../shell';
import CreativeDisclaimer from '../disclaimer';
import { OptionSwitches } from '../option-switches';
import { parseVideoJobId, visualFactoryPath } from '../paths';
import { submissionFailed, submissionUnconfirmed } from './video-failures';
import { VideoResult } from './video-result';

const imageLabels: Record<VideoToolId, string> = {
  prompt: '参考图片',
  room: '客房广角图',
  highlights: '场景图片',
};

export default function VideoStudio({
  id,
  settings,
  settingsFailed,
  videoEnabled,
  initialMaterialId,
  taskId,
  onRefreshSettings,
}: {
  id: VideoToolId;
  settings?: VideoToolView;
  settingsFailed: boolean;
  videoEnabled: boolean;
  initialMaterialId?: string;
  taskId?: string;
  onRefreshSettings(): void;
}) {
  const { showSubscriptionRequired } = useDashboard();
  const tool = videoTools[id];
  const isRoom = id === 'room';
  const isHighlights = id === 'highlights';
  const usesConfiguredRatios = isRoom || isHighlights;
  const [preferredDuration, setDuration] = useState<VideoDuration>(tool.defaultDuration);
  const [preferredRatio, setRatio] = useState<VideoRatio>('16:9');
  const [prompt, setPrompt] = useState('');
  const [lightingId, setLightingId] = useState<string>();
  const [selectedExtraIds, setSelectedExtraIds] = useState<string[]>([]);
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [activeId, setActiveId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [prefilling, setPrefilling] = useState(Boolean(initialMaterialId));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  const submitLock = useRef(false);
  const dragging = useRef<number | null>(null);
  const options = settings?.options;
  const promptOptions = settings?.promptOptions ?? [];
  const lightingOptions = isRoom ? promptOptions.filter(({ id }) => isRoomLightingOption(id)) : [];
  const extraOptions = isRoom
    ? promptOptions.filter(({ id }) => !isRoomLightingOption(id))
    : promptOptions;
  const lighting = lightingOptions.find(({ id }) => id === lightingId);
  const duration =
    !isRoom && options?.length && !options.some((option) => option.duration === preferredDuration)
      ? options[0]!.duration
      : preferredDuration;
  const ratios =
    options?.filter((option) => option.duration === duration).map((option) => option.ratio) ??
    (usesConfiguredRatios ? [] : videoRatios);
  const fallbackRatio = usesConfiguredRatios && ratios.includes('16:9') ? '16:9' : ratios[0];
  const ratio = ratios.includes(preferredRatio)
    ? preferredRatio
    : (fallbackRatio ?? (usesConfiguredRatios ? undefined : preferredRatio));
  const currentOption = options?.find(
    (option) => option.duration === duration && option.ratio === ratio,
  );
  const shots = videoShotCount(duration);
  const maximum = currentOption?.maxImages ?? (id === 'room' ? 1 : id === 'highlights' ? shots : 5);
  const active = references.find((item) => item.id === activeId) ?? references[0];
  const activeIndex = references.findIndex((item) => item.id === active?.id);
  const price = settings?.prices[duration];
  const [width, height] = (ratio ?? '16:9').split(':').map(Number);
  const inputsReady =
    references.length >= 1 &&
    references.length <= maximum &&
    references.every((ref) => ref.available !== false) &&
    (id !== 'highlights' || references.length === maximum) &&
    (id !== 'prompt' || Boolean(prompt.trim())) &&
    (!lightingOptions.length || Boolean(lighting));
  const canSubmit = Boolean(
    videoEnabled &&
    currentOption &&
    price &&
    settings?.modelRevision !== undefined &&
    inputsReady &&
    !uploading &&
    !prefilling &&
    !submitting &&
    !unconfirmed &&
    !taskId,
  );
  const providerStatus = !videoEnabled
    ? VIDEO_DISABLED
    : !settings
      ? isRoom && settingsFailed
        ? '视频配置读取失败'
        : '正在读取视频配置'
      : !options
        ? '视频模型待配置'
        : !currentOption
          ? isRoom
            ? `当前全平台视频模型不支持 ${duration} 秒单图房型视频`
            : '当前全平台视频模型不支持此工具'
          : !price
            ? '此时长待定价'
            : references.length > maximum
              ? '已选图片超过当前规格，请移除多余图片'
              : '成片入库后扣积分';

  useEffect(() => {
    if (!initialMaterialId) return;
    if (!/^[0-9a-f-]{36}$/i.test(initialMaterialId)) {
      setError('无法读取这张作品图，请重新选择图片');
      setPrefilling(false);
      return;
    }
    let current = true;
    api<MaterialView>(`/materials/${encodeURIComponent(initialMaterialId)}`).then(
      (material) => {
        if (!current) return;
        if (material.contentType.startsWith('image/'))
          setReferences([{ ...asReference(material), previewUrl: material.thumbnailUrl ?? '' }]);
        else setError('请选择可用的图片素材');
        setPrefilling(false);
      },
      (cause: unknown) => {
        if (!current) return;
        setError(messageOf(cause));
        setPrefilling(false);
      },
    );
    return () => {
      current = false;
    };
  }, [initialMaterialId]);

  function changeDuration(next: VideoDuration) {
    setDuration(next);
    if (usesConfiguredRatios && ratio) setRatio(ratio);
    if (id === 'highlights' && references.length > videoShotCount(next)) {
      setReferences(references.slice(0, videoShotCount(next)));
      setNotice('已保留前 5 张图。其余图片仍在素材库，可在 15 秒档重新添加。');
    } else setNotice('');
  }

  function move(from: number, to: number) {
    if (from < 0 || to < 0 || from === to || to >= references.length) return;
    const next = [...references];
    const [item] = next.splice(from, 1);
    if (!item) return;
    next.splice(to, 0, item);
    setReferences(next);
    setActiveId(item.id);
  }

  async function generate() {
    const composerUrl = new URL(window.location.href);
    if (
      !canSubmit ||
      !ratio ||
      submitLock.current ||
      parseVideoJobId(composerUrl.searchParams.get('job')) ||
      !price ||
      settings?.modelRevision === undefined
    )
      return;
    const selectedOptionIds = promptOptions
      .filter(({ id }) => id === lighting?.id || selectedExtraIds.includes(id))
      .map(({ id }) => id);
    const data = {
      tool: id,
      duration,
      ratio,
      materialIds: references.map((reference) => reference.id),
      ...(id === 'prompt' ? { prompt: prompt.trim() } : {}),
      ...(selectedOptionIds.length > 0 && { selectedOptionIds }),
      expectedCredits: price,
      modelRevision: settings.modelRevision,
      ...(settings.settingsRevision !== undefined && {
        settingsRevision: settings.settingsRevision,
      }),
    };
    const payload = JSON.stringify(data);
    const key =
      submission.current?.payload === payload ? submission.current.key : crypto.randomUUID();
    submission.current = { key, payload };
    submitLock.current = true;
    setSubmitting(true);
    setError('');
    let sent = false;
    try {
      const result = await api<VideoTaskView>(
        '/video-jobs',
        'POST',
        { ...data, idempotencyKey: key },
        {
          timeoutMs: 30_000,
          onSend: () => {
            sent = true;
          },
        },
      );
      const acceptedTaskId = parseVideoJobId(result?.id);
      if (!acceptedTaskId) {
        setUnconfirmed(true);
        return;
      }
      submission.current = null;
      if (window.location.href === composerUrl.href) {
        composerUrl.searchParams.set('job', acceptedTaskId);
        window.history.replaceState(null, '', composerUrl);
      }
    } catch (cause) {
      if (showSubscriptionRequired(cause)) return;
      if (sent && (!(cause instanceof ApiError) || cause.status === 408 || cause.status >= 500)) {
        setUnconfirmed(true);
      } else if (
        sent &&
        cause instanceof ApiError &&
        cause.message !== '请求失败' &&
        cause.message !== '服务暂不可用'
      ) {
        setError(cause.message);
        if (cause.status === 409 || cause.status === 403) onRefreshSettings();
      } else {
        setError('提交失败。' + submissionFailed);
      }
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  function returnToComposer() {
    const url = new URL(window.location.href);
    url.searchParams.delete('job');
    window.history.replaceState(null, '', url);
  }

  return (
    <div className="video-workspace">
      <section className="panel video-settings" aria-labelledby="video-settings-heading">
        <h2 id="video-settings-heading">创作设置</h2>
        {settings?.disclaimer && <CreativeDisclaimer text={settings.disclaimer} />}
        <fieldset className="video-choice-group" disabled={uploading || submitting}>
          <legend>视频时长</legend>
          <div className="video-choices">
            {tool.durations.map((seconds) => (
              <label key={seconds}>
                <input
                  type="radio"
                  name="video-duration"
                  checked={duration === seconds}
                  disabled={Boolean(
                    !isRoom && options && !options.some((option) => option.duration === seconds),
                  )}
                  onChange={() => changeDuration(seconds)}
                />
                <span>{seconds} 秒</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          视频画幅
          <select
            disabled={submitting || !ratio}
            value={ratio ?? ''}
            onChange={(event) => setRatio(event.target.value as VideoRatio)}
          >
            {!ratio && <option value="">暂无可用画幅</option>}
            {(usesConfiguredRatios ? ratios : videoRatios).map((value) => (
              <option key={value} value={value} disabled={!ratios.includes(value)}>
                {value}
                {isHighlights && (value === '9:16' ? ' 竖屏' : ' 横屏')}
              </option>
            ))}
          </select>
        </label>
        {id === 'room' && (
          <>
            <div className="video-shot-fields">
              <label>
                视频分镜数量
                <input readOnly value={`${shots} 个`} />
              </label>
              <label>
                分镜数量
                <input readOnly value={`${shots} 个`} />
              </label>
            </div>
            {lightingOptions.length > 0 && (
              <fieldset className="video-choice-group" disabled={submitting}>
                <legend>客房光线</legend>
                <div className="video-choices">
                  {lightingOptions.map(({ id, label }) => (
                    <label key={id}>
                      <input
                        type="radio"
                        name="room-lighting"
                        value={id}
                        checked={lighting?.id === id}
                        onChange={() => setLightingId(id)}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
        <OptionSwitches
          options={extraOptions}
          selectedIds={selectedExtraIds}
          onChange={setSelectedExtraIds}
          disabled={submitting}
        />
        <div>
          {prefilling && (
            <p className="muted video-note" role="status">
              正在载入作品图片…
            </p>
          )}
          {error && <ErrorNotice message={error} />}
          {unconfirmed && (
            <div className="error-notice" role="status">
              <span>提交结果待确认。{submissionUnconfirmed}</span>
              <Link className="text-link" href={visualFactoryPath + '?history=1'}>
                查看创作记录
              </Link>
            </div>
          )}
          <ReferencePicker
            compact
            label={imageLabels[id]}
            value={references}
            maximum={maximum}
            replaceSingle={id === 'room'}
            disabled={prefilling || submitting}
            onChange={setReferences}
            onBusyChange={setUploading}
          />
          <p className="muted video-note">
            {id === 'prompt'
              ? maximum === 1
                ? '请上传 1 张参考图。'
                : `第 1 张必传，其余 ${maximum - 1} 张选传。`
              : id === 'room'
                ? '上传 1 张精修客房广角图。'
                : `上传 ${maximum} 张不同场景的精修图，按入镜顺序排列。`}
          </p>
          {notice && (
            <p className="muted video-note" role="status">
              {notice}
            </p>
          )}
        </div>
        {id === 'prompt' && (
          <label>
            提示词（必填）
            <textarea
              required
              rows={4}
              maxLength={4000}
              value={prompt}
              disabled={submitting}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="例如，镜头从床尾缓慢向窗边推进，保留家具和窗景。"
            />
          </label>
        )}
        <div className="video-submit">
          <div>
            <strong aria-live="polite">
              {price
                ? `${displayCredits(price)} 积分`
                : settings
                  ? '待定价'
                  : settingsFailed
                    ? '定价暂不可用'
                    : '定价读取中'}
            </strong>
            <span
              id="video-provider-status"
              className="muted"
              aria-live={isRoom ? 'polite' : undefined}
            >
              {providerStatus}
            </span>
          </div>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void generate()}
            aria-describedby="video-provider-status"
          >
            {submitting ? '正在提交…' : '生成视频'}
          </button>
        </div>
      </section>
      {taskId ? (
        <VideoResult id={taskId} key={taskId} onBack={returnToComposer} />
      ) : (
        <section className="panel video-preview" aria-labelledby="video-preview-heading">
          <div className="video-preview-header">
            <h2 id="video-preview-heading">构图预览</h2>
            <span className="muted">
              {ratio && `${ratio} · `}
              {duration} 秒
            </span>
          </div>
          <div className="video-preview-mat">
            {ratio ? (
              <div
                className="video-preview-frame"
                style={{
                  aspectRatio: `${width} / ${height}`,
                  width: `min(100%, ${Math.round((300 * width) / height)}px)`,
                }}
              >
                {active?.previewUrl ? (
                  <img
                    src={active.previewUrl}
                    alt={`第 ${activeIndex + 1} 张图片的画幅预览`}
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div>
                    <Icon name="image" size={32} />
                    <span>选择图片后预览画幅</span>
                  </div>
                )}
              </div>
            ) : (
              <span className="muted">暂无画幅预览</span>
            )}
          </div>
          {id === 'highlights' || references.length > 1 ? (
            <div className="video-sequence">
              <div className="video-preview-header">
                <h3>{id === 'highlights' ? '入镜顺序' : '图片顺序'}</h3>
                {references.length > 1 && (
                  <div className="video-move">
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => move(activeIndex, activeIndex - 1)}
                      disabled={uploading || activeIndex <= 0}
                    >
                      前移
                    </button>
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => move(activeIndex, activeIndex + 1)}
                      disabled={uploading || activeIndex >= references.length - 1}
                    >
                      后移
                    </button>
                  </div>
                )}
              </div>
              <ol className="video-slots">
                {Array.from(
                  { length: id === 'highlights' ? maximum : references.length },
                  (_, index) => {
                    const reference = references[index];
                    return (
                      <li
                        key={reference?.id ?? `slot-${index}`}
                        draggable={Boolean(reference && references.length > 1 && !uploading)}
                        onDragStart={(event) => {
                          dragging.current = index;
                          event.dataTransfer.setData('text/plain', String(index + 1));
                          event.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(event) => {
                          if (dragging.current !== null && reference) event.preventDefault();
                        }}
                        onDrop={(event) => {
                          if (dragging.current === null) return;
                          event.preventDefault();
                          move(dragging.current, index);
                          dragging.current = null;
                        }}
                        onDragEnd={() => {
                          dragging.current = null;
                        }}
                      >
                        {reference ? (
                          <button
                            type="button"
                            aria-label={`预览第 ${index + 1} 张图片`}
                            aria-pressed={active?.id === reference.id}
                            onClick={() => setActiveId(reference.id)}
                          >
                            {reference.previewUrl && (
                              <img
                                src={reference.previewUrl}
                                alt=""
                                draggable={false}
                                referrerPolicy="no-referrer"
                              />
                            )}
                            <span>{index + 1}</span>
                          </button>
                        ) : (
                          <div aria-label={`第 ${index + 1} 张待添加`}>
                            <Icon name="image" size={18} />
                            <span>{index + 1}</span>
                          </div>
                        )}
                      </li>
                    );
                  },
                )}
              </ol>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
