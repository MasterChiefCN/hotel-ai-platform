import type { MaterialUploadProgress } from '../../../packages/client/src/materials';

export default function UploadProgress({ progress }: { progress: MaterialUploadProgress }) {
  return (
    <div className="image-upload-progress" aria-busy="true">
      <div className="image-upload-heading">
        <strong role="status">
          {progress.percent === 100 ? '上传完成，正在处理图片…' : '正在上传图片'}
          {`（${progress.current}/${progress.total}）`}
        </strong>
        <span>{progress.percent}%</span>
      </div>
      <progress aria-label="图片上传进度" max={100} value={progress.percent} />
      <small title={progress.fileName}>{progress.fileName}</small>
    </div>
  );
}
