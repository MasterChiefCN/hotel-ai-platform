'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import { REFERENCE_MAX_BYTES } from '../../../../../packages/contracts/src/references';
import type { MaterialUploadProgress } from '../../../../../packages/client/src/materials';
import Modal from '../../modal';
import { ErrorNotice, Icon } from '../../ui';
import UploadProgress from '../../upload-progress';

type Facing = 'user' | 'environment';
type CameraRequest = {
  facing: Facing;
  previous?: Facing;
  deviceId?: string;
  previousDeviceId?: string;
};
type PhotoCapture = {
  file: File;
  url: string;
  width: number;
  height: number;
};

function openCamera(facing: Facing, exact: boolean) {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: exact ? { exact: facing } : { ideal: facing },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  });
}

function openCameraDevice(deviceId: string) {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: { exact: deviceId },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  });
}

function cameraError(error: unknown) {
  switch ((error as Error | undefined)?.name) {
    case 'NotAllowedError':
      return '请在浏览器中允许使用摄像头，然后重试。';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return '没有找到可用的摄像头。';
    case 'NotReadableError':
      return '摄像头暂时无法使用，请关闭占用摄像头的应用后重试。';
    default:
      return '无法打开摄像头，请重试或改用本地上传。';
  }
}

async function listVideoInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput' && Boolean(device.deviceId));
  } catch {
    return [];
  }
}

function MirrorIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v18M8 7l-5 5 5 5V7Zm8 0 5 5-5 5V7Z" />
    </svg>
  );
}

export default function CameraModal({
  busy,
  error,
  progress,
  folderName,
  onClose,
  onRetake,
  onConfirm,
  onFallbackUpload,
}: {
  busy: boolean;
  error: string;
  progress?: MaterialUploadProgress;
  folderName: string;
  onClose(): void;
  onRetake(): void;
  onConfirm(file: File): void;
  onFallbackUpload?(): void;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const mounted = useRef(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const devicesRef = useRef<MediaDeviceInfo[]>([]);

  const [request, setRequest] = useState<CameraRequest>({ facing: 'environment' });
  const [lens, setLens] = useState<{ facing?: Facing; preferred: Facing; deviceId?: string }>({
    preferred: 'environment',
  });
  const [status, setStatus] = useState<'opening' | 'ready' | 'error'>('opening');
  const [cameraMessage, setCameraMessage] = useState('');
  const [switchHint, setSwitchHint] = useState('');
  const [streamSize, setStreamSize] = useState<{ width: number; height: number }>();
  const [showGrid, setShowGrid] = useState(false);
  const [mirrorOverride, setMirrorOverride] = useState<boolean | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [taking, setTaking] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [photo, setPhoto] = useState<PhotoCapture>();

  const currentFacing = lens.facing ?? lens.preferred;
  const mirrored = mirrorOverride ?? currentFacing === 'user';

  const showHint = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setSwitchHint(message);
    toastTimer.current = setTimeout(() => {
      if (mounted.current) setSwitchHint('');
    }, 3500);
  }, []);

  useEffect(() => {
    mounted.current = true;
    shellRef.current?.focus({ preventScroll: true });
    return () => {
      mounted.current = false;
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (photo) return () => URL.revokeObjectURL(photo.url);

    const view = video.current;
    if (!view) return;
    const player: HTMLVideoElement = view;
    let cancelled = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraMessage('当前页面无法使用摄像头，请通过 HTTPS 打开网站或改用本地上传。');
        setStatus('error');
        return;
      }
      try {
        let requestedFacing = request.facing;
        try {
          stream = request.deviceId
            ? await openCameraDevice(request.deviceId)
            : await openCamera(request.facing, Boolean(request.previous));
        } catch (cause) {
          if (!request.previous || cancelled) throw cause;
          const others = devicesRef.current.filter(
            (device) => device.deviceId && device.deviceId !== request.previousDeviceId,
          );
          const previousIndex = devicesRef.current.findIndex(
            (device) => device.deviceId === request.previousDeviceId,
          );
          const nextDevice =
            previousIndex >= 0 && devicesRef.current.length > 1
              ? devicesRef.current[(previousIndex + 1) % devicesRef.current.length]
              : others[0];
          if (nextDevice?.deviceId && nextDevice.deviceId !== request.previousDeviceId) {
            try {
              stream = await openCameraDevice(nextDevice.deviceId);
            } catch {
              requestedFacing = request.previous;
              stream = await openCamera(requestedFacing, false);
              if (!cancelled) showHint('未能切换镜头，已保留原摄像头');
            }
          } else {
            requestedFacing = request.previous;
            stream = await openCamera(requestedFacing, false);
            if (!cancelled) showHint('当前设备仅检测到单个可用镜头');
          }
        }
        if (cancelled) {
          stop();
          return;
        }
        const settings = stream.getVideoTracks()[0]?.getSettings();
        const mode = settings?.facingMode;
        const activeDeviceId =
          typeof settings?.deviceId === 'string' && settings.deviceId
            ? settings.deviceId
            : request.deviceId;
        const enumerated = await listVideoInputs();
        if (!cancelled && enumerated.length) {
          devicesRef.current = enumerated;
        }
        if (cancelled) {
          stop();
          return;
        }
        setLens({
          facing: mode === 'user' || mode === 'environment' ? mode : undefined,
          preferred: requestedFacing,
          deviceId: activeDeviceId,
        });
        player.srcObject = stream;
        await player.play();
        if (!cancelled) {
          if (player.videoWidth && player.videoHeight) {
            setStreamSize({ width: player.videoWidth, height: player.videoHeight });
          }
          setStatus('ready');
        }
      } catch (cause) {
        stop();
        if (!cancelled) {
          setCameraMessage(cameraError(cause));
          setStatus('error');
        }
      }
    }
    void start();
    return () => {
      cancelled = true;
      stop();
      player.srcObject = null;
    };
  }, [request, photo, showHint]);

  const restart = useCallback((next: CameraRequest) => {
    setStatus('opening');
    setCameraMessage('');
    setStreamSize(undefined);
    setPhoto(undefined);
    setRequest(next);
  }, []);

  const takePhoto = useCallback(async () => {
    const player = video.current;
    if (!player?.videoWidth || !player.videoHeight || taking) return;
    setTaking(true);
    setCameraMessage('');
    setSwitchHint('');
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashing(true);
    flashTimer.current = setTimeout(() => {
      if (mounted.current) setFlashing(false);
    }, 180);
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 4096 / Math.max(player.videoWidth, player.videoHeight));
      canvas.width = Math.max(1, Math.floor(player.videoWidth * scale));
      canvas.height = Math.max(1, Math.floor(player.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      if (mirrored) {
        context.translate(canvas.width, 0);
        context.scale(-1, 1);
      }
      context.drawImage(player, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9),
      );
      if (!mounted.current) return;
      if (!blob?.size) throw new Error();
      if (blob.size > REFERENCE_MAX_BYTES) {
        setCameraMessage('照片超过 10 MiB，请重新拍摄。');
        return;
      }
      setPhoto({
        file: new File([blob], '拍摄照片.jpg', { type: 'image/jpeg' }),
        url: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height,
      });
    } catch {
      if (mounted.current) setCameraMessage('未能拍摄照片，请重试。');
    } finally {
      if (mounted.current) setTaking(false);
    }
  }, [mirrored, taking]);

  const flipPhoto = useCallback(async () => {
    if (!photo || busy || flipping) return;
    setFlipping(true);
    try {
      const image = new Image();
      image.src = photo.url;
      await image.decode();
      if (!mounted.current) return;
      const canvas = document.createElement('canvas');
      canvas.width = photo.width;
      canvas.height = photo.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9),
      );
      if (!mounted.current || !blob?.size) return;
      setPhoto({
        file: new File([blob], '拍摄照片.jpg', { type: 'image/jpeg' }),
        url: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height,
      });
    } catch {
      // 保留当前照片
    } finally {
      if (mounted.current) setFlipping(false);
    }
  }, [photo, busy, flipping]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'BUTTON' ||
        tag === 'INPUT' ||
        tag === 'SELECT' ||
        tag === 'TEXTAREA' ||
        tag === 'A'
      ) {
        return;
      }
      if (!photo && status === 'ready' && !taking && event.code === 'Space') {
        event.preventDefault();
        void takePhoto();
      } else if (photo && !busy && !flipping && event.key === 'Enter') {
        event.preventDefault();
        onConfirm(photo.file);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photo, status, taking, busy, flipping, takePhoto, onConfirm]);

  const { facing } = lens;
  const title = photo ? '确认照片' : '拍照上传';
  const stageAspect = photo
    ? `${photo.width} / ${photo.height}`
    : streamSize
      ? `${streamSize.width} / ${streamSize.height}`
      : undefined;

  return (
    <Modal title={title} className="mat-camera-modal" busy={busy} hideClose onClose={onClose}>
      <div className="mat-cam-shell" ref={shellRef} tabIndex={-1}>
        <header className="mat-cam-header">
          <div className="mat-cam-title-group">
            <h2>{title}</h2>
            <span className="mat-cam-folder-pill">
              <Icon name="folder" size={13} />
              <span>存入：{folderName}</span>
            </span>
          </div>

          <div className="mat-cam-head-tools">
            {!photo && status === 'ready' && (
              <>
                <button
                  type="button"
                  className="mat-cam-icon-btn"
                  aria-pressed={showGrid}
                  aria-label="构图辅助线"
                  title="构图辅助线"
                  onClick={() => setShowGrid((v) => !v)}
                >
                  <Icon name="grid" size={15} />
                </button>
                <button
                  type="button"
                  className="mat-cam-icon-btn"
                  aria-pressed={mirrored}
                  aria-label="镜像预览"
                  title="镜像预览"
                  onClick={() => setMirrorOverride(!mirrored)}
                >
                  <MirrorIcon />
                </button>
              </>
            )}
            {photo && (
              <button
                type="button"
                className="mat-cam-icon-btn"
                aria-label="水平翻转"
                title="水平翻转"
                disabled={busy || flipping}
                onClick={() => void flipPhoto()}
              >
                <MirrorIcon />
              </button>
            )}
            <button
              type="button"
              className="mat-cam-close-btn"
              aria-label="关闭窗口"
              disabled={busy}
              onClick={onClose}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>

        <div
          className="mat-cam-stage"
          style={stageAspect ? ({ '--cam-aspect': stageAspect } as React.CSSProperties) : undefined}
        >
          {photo ? (
            <>
              <img src={photo.url} alt="拍摄照片预览" />
              <span className="mat-cam-meta-pill">
                {photo.width} × {photo.height} · {storageSize(String(photo.file.size))}
              </span>
            </>
          ) : (
            <video
              ref={video}
              autoPlay
              playsInline
              muted
              disablePictureInPicture
              disableRemotePlayback
              controlsList="nodownload nofullscreen noremoteplayback"
              aria-label="摄像头预览"
              className={mirrored ? 'is-mirrored' : undefined}
              onLoadedMetadata={() => {
                const player = video.current;
                if (player?.videoWidth && player.videoHeight) {
                  setStreamSize({ width: player.videoWidth, height: player.videoHeight });
                }
              }}
            />
          )}

          {!photo && status === 'ready' && showGrid && (
            <div className="mat-cam-grid" aria-hidden="true">
              <span className="is-v1" />
              <span className="is-v2" />
              <span className="is-h1" />
              <span className="is-h2" />
            </div>
          )}

          {flashing && <div className="mat-cam-flash" aria-hidden="true" />}

          {!photo && switchHint && (
            <div className="mat-cam-toast" role="status">
              {switchHint}
            </div>
          )}

          {!photo && status === 'opening' && (
            <div className="mat-cam-opening">
              <span className="mat-cam-spinner" aria-hidden="true" />
              <span role="status">正在连接摄像头…</span>
            </div>
          )}

          {!photo && status === 'error' && (
            <div className="mat-cam-error-card" role="alert">
              <div className="mat-cam-error-icon">
                <Icon name="camera" size={24} />
              </div>
              <strong>无法访问摄像头</strong>
              <p>{cameraMessage}</p>
              <div className="mat-cam-error-actions">
                <button
                  type="button"
                  className="mat-cam-primary-btn"
                  onClick={() =>
                    restart({
                      facing: currentFacing,
                      deviceId: lens.facing ? undefined : lens.deviceId,
                    })
                  }
                >
                  重试
                </button>
                {onFallbackUpload && (
                  <button
                    type="button"
                    className="mat-cam-secondary-btn"
                    onClick={onFallbackUpload}
                  >
                    改用本地上传
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {(photo ? error : status !== 'error' ? cameraMessage : '') && (
          <div className="mat-cam-feedback">
            <ErrorNotice message={photo ? error : cameraMessage} />
          </div>
        )}

        <footer className="mat-cam-dock">
          {photo ? (
            <>
              {progress && <UploadProgress progress={progress} />}
              <div className="mat-cam-confirm-actions">
                <button
                  type="button"
                  className="mat-cam-secondary-btn"
                  disabled={busy || flipping}
                  onClick={() => {
                    onRetake();
                    restart({
                      facing: currentFacing,
                      deviceId: lens.facing ? undefined : lens.deviceId,
                    });
                  }}
                >
                  <Icon name="refresh" size={15} /> 重新拍摄
                </button>
                <button
                  type="button"
                  className="mat-cam-primary-btn"
                  disabled={busy || flipping}
                  onClick={() => onConfirm(photo.file)}
                >
                  <Icon name="check" size={16} /> 确认入库
                </button>
              </div>
            </>
          ) : status !== 'error' ? (
            <div className="mat-cam-controls">
              <div className="mat-cam-lens-badge">
                <span className="mat-cam-lens-dot" aria-hidden="true" />
                <span>
                  {facing === 'environment'
                    ? '后置摄像头'
                    : facing === 'user'
                      ? '前置摄像头'
                      : '摄像头'}
                </span>
              </div>

              <div className="mat-cam-shutter-wrap">
                <button
                  type="button"
                  className="mat-cam-shutter"
                  aria-label="拍摄照片"
                  disabled={status !== 'ready' || taking}
                  onClick={() => void takePhoto()}
                >
                  <span className="mat-cam-shutter-core" aria-hidden="true" />
                </button>
                <span className="mat-cam-shortcut" aria-hidden="true">
                  空格键拍照
                </span>
              </div>

              <button
                type="button"
                className="mat-cam-switch-btn"
                disabled={status !== 'ready' || taking}
                onClick={() => {
                  setMirrorOverride(null);
                  setSwitchHint('');
                  restart({
                    facing: currentFacing === 'environment' ? 'user' : 'environment',
                    previous: currentFacing,
                    previousDeviceId: lens.deviceId,
                  });
                }}
              >
                <Icon name="flipCamera" size={16} />
                <span>切换镜头</span>
              </button>
            </div>
          ) : (
            <div className="mat-cam-error-foot">
              <span>支持拖拽图片到素材库页面直接上传</span>
            </div>
          )}
        </footer>
      </div>
    </Modal>
  );
}
