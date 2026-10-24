import { ApiError } from './index';
import {
  REFERENCE_MAX_BYTES,
  REFERENCE_UPLOAD_PATH,
  type ReferenceView,
} from '../../contracts/src/references';
export type SelectedReference = ReferenceView & { previewUrl: string };
export async function uploadReference(
  file: File,
  progress: (percent: number) => void,
): Promise<ReferenceView> {
  if (!file.size || file.size > REFERENCE_MAX_BYTES)
    throw new ApiError('参考图不能超过 10 MiB', 400);
  const response = await fetch('/api/v1/auth/csrf', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new ApiError('暂时无法连接账号服务', response.status);
  const csrf = (await response.json()) as { csrfToken: string };
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', REFERENCE_UPLOAD_PATH);
    xhr.timeout = 60000;
    xhr.setRequestHeader('x-csrf-token', csrf.csrfToken);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = xhr.ontimeout = () => reject(new ApiError('参考图上传中断，请重试', 502));
    xhr.onload = () => {
      try {
        const result = JSON.parse(xhr.responseText) as ReferenceView & { message?: string };
        if (xhr.status < 200 || xhr.status >= 300)
          reject(new ApiError(result.message ?? '参考图上传失败', xhr.status));
        else resolve(result);
      } catch {
        reject(new ApiError('参考图上传失败', xhr.status));
      }
    };
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
