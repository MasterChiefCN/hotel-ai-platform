import { ApiError, getCsrfToken } from './index';
import { MATERIAL_UPLOAD_PATH, type MaterialView } from '../../contracts/src/materials';
import { REFERENCE_MAX_BYTES, type ReferenceView } from '../../contracts/src/references';
export interface MaterialUploadProgress {
  fileName: string;
  current: number;
  total: number;
  percent: number;
}
export function asReference(m: MaterialView): ReferenceView {
  return {
    id: m.id,
    contentType: m.contentType,
    sizeBytes: m.sizeBytes,
    width: m.width ?? 0,
    height: m.height ?? 0,
    available: m.state === 'READY',
    expiresAt: null,
    cleanupError: m.cleanupError,
  };
}
export async function uploadMaterial(
  file: File,
  progress: (percent: number) => void,
  options: { useDateName?: boolean; folderId?: string } = {},
): Promise<MaterialView> {
  if (!file.size || file.size > REFERENCE_MAX_BYTES) throw new ApiError('图片不能超过 10 MiB', 400);
  const csrf = await getCsrfToken();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', MATERIAL_UPLOAD_PATH);
    xhr.timeout = 60000;
    xhr.setRequestHeader('x-csrf-token', csrf);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        progress(Math.min(100, Math.floor((e.loaded / e.total) * 100)));
    };
    // Sending the body is distinct from the server validating and saving the image.
    xhr.upload.onload = () => progress(100);
    xhr.onerror = xhr.ontimeout = () =>
      reject(new ApiError('图片上传中断，请查询素材库后重试', 502));
    xhr.onload = () => {
      try {
        const value = JSON.parse(xhr.responseText) as MaterialView & { message?: string };
        if (xhr.status >= 200 && xhr.status < 300) resolve(value);
        else reject(new ApiError(value.message ?? '图片上传失败', xhr.status));
      } catch {
        reject(new ApiError('图片上传失败', xhr.status));
      }
    };
    const form = new FormData();
    const filename = options.useDateName ? 'blob' : file.name || 'blob';
    // Browsers escape quotes and line breaks in multipart filename parameters.
    if (/["\r\n]/u.test(filename)) form.append('name', filename);
    if (options.folderId) form.append('folderId', options.folderId);
    form.append('file', file, filename);
    xhr.send(form);
  });
}
