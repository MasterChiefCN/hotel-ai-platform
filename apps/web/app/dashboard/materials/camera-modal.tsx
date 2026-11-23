import { useEffect, useRef, useState } from 'react';
import { REFERENCE_MAX_BYTES } from '../../../../../packages/contracts/src/references';
import type { MaterialUploadProgress } from '../../../../../packages/client/src/materials';
import Modal from '../../modal';
import { ErrorNotice, Icon } from '../../ui';
import UploadProgress from '../../upload-progress';

type Facing = 'user' | 'environment';
type CameraRequest = { facing: Facing; previous?: Facing };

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
      return '无法打开摄像头，请重试或使用「上传图片」。';
  }
}

export default function CameraModal({
  busy,
  error,
  progress,
  onClose,
  onRetake,
  onConfirm,
}: {
  busy: boolean;
  error: string;
  progress?: MaterialUploadProgress;
  onClose(): void;
  onRetake(): void;
  onConfirm(file: File): void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const mounted = useRef(false);
  const [request, setRequest] = useState<CameraRequest>({ facing: 'environment' });
  const [lens, setLens] = useState<{ facing?: Facing; preferred: Facing }>({
    preferred: 'environment',
  });
  const [status, setStatus] = useState<'opening' | 'ready' | 'error'>('opening');
  const [cameraMessage, setCameraMessage] = useState('');
  const [taking, setTaking] = useState(false);
  const [photo, setPhoto] = useState<{ file: File; url: string }>();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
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
        setCameraMessage('当前页面无法使用摄像头，请通过 HTTPS 打开网站或使用「上传图片」。');
        setStatus('error');
        return;
      }
      try {
        let requestedFacing = request.facing;
        try {
          stream = await openCamera(request.facing, Boolean(request.previous));
        } catch (cause) {
          if (!request.previous || cancelled) throw cause;
          requestedFacing = request.previous;
          stream = await openCamera(requestedFacing, false);
          if (!cancelled) setCameraMessage('未能切换镜头，已恢复原摄像头。');
        }
        if (cancelled) {
          stop();
          return;
        }
        const mode = stream.getVideoTracks()[0]?.getSettings().facingMode;
        setLens({
          facing: mode === 'user' || mode === 'environment' ? mode : undefined,
          preferred: requestedFacing,
        });
        player.srcObject = stream;
        await player.play();
        if (!cancelled) setStatus('ready');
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
  }, [request, photo]);

  function restart(next: CameraRequest) {
    setStatus('opening');
    setCameraMessage('');
    setPhoto(undefined);
    setRequest(next);
  }

  async function takePhoto() {
    const player = video.current;
    if (!player?.videoWidth || !player.videoHeight || taking) return;
    setTaking(true);
    setCameraMessage('');
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 4096 / Math.max(player.videoWidth, player.videoHeight));
      canvas.width = Math.max(1, Math.floor(player.videoWidth * scale));
      canvas.height = Math.max(1, Math.floor(player.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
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
      });
    } catch {
      if (mounted.current) setCameraMessage('未能拍摄照片，请重试。');
    } finally {
      if (mounted.current) setTaking(false);
    }
  }

  const { facing } = lens;
  const currentFacing = facing ?? lens.preferred;
  const title = photo ? '确认照片' : '拍照上传';
  return (
    <Modal title={title} className="mat-camera-modal" busy={busy} onClose={onClose}>
      <h2>{title}</h2>
      <div className="mat-camera-stage">
        {photo ? (
          <img src={photo.url} alt="拍摄照片预览" />
        ) : (
          <video ref={video} autoPlay playsInline muted aria-label="摄像头预览" />
        )}
        {!photo && status === 'opening' && <span role="status">正在打开摄像头…</span>}
      </div>
      {(photo ? error : cameraMessage) && <ErrorNotice message={photo ? error : cameraMessage} />}
      {photo ? (
        <>
          {progress && <UploadProgress progress={progress} />}
          <div className="mat-camera-actions">
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => {
                onRetake();
                restart({ facing: currentFacing });
              }}
            >
              <Icon name="refresh" size={16} /> 重新拍摄
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => onConfirm(photo.file)}
            >
              <Icon name="check" size={17} /> 确认入库
            </button>
          </div>
        </>
      ) : status === 'error' ? (
        <button
          type="button"
          className="outline"
          onClick={() => restart({ facing: currentFacing })}
        >
          重试
        </button>
      ) : (
        <div className="mat-camera-controls">
          <span>
            {facing === 'environment' ? '后置摄像头' : facing === 'user' ? '前置摄像头' : '摄像头'}
          </span>
          <button
            type="button"
            className="mat-camera-shutter"
            aria-label="拍摄照片"
            disabled={status !== 'ready' || taking}
            onClick={() => void takePhoto()}
          />
          <button
            type="button"
            className="outline"
            disabled={status !== 'ready' || taking}
            onClick={() =>
              restart({
                facing: currentFacing === 'environment' ? 'user' : 'environment',
                previous: currentFacing,
              })
            }
          >
            <Icon name="flipCamera" size={17} /> 切换镜头
          </button>
        </div>
      )}
    </Modal>
  );
}
