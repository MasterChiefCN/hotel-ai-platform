import { api, ApiError } from './index';
import type { AssetDownloadView } from '../../contracts/src/generation';

const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export async function downloadImage(url: string, name = '智宿AI原图'): Promise<void> {
  return saveMedia(url, name, 'image');
}

async function saveMedia(
  url: string,
  name: string | undefined,
  kind: 'image' | 'video',
): Promise<void> {
  const mediaLabel = kind === 'video' ? '视频' : '图片';
  let blob: Blob;
  try {
    // Cross-origin download attributes are ignored; save a local Blob instead.
    const response = await fetch(url, {
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      // An <img> preview may have cached this URL without CORS headers.
      // Fetch fresh headers without altering signed URLs or relying on CDN Vary support.
      cache: 'no-store',
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new ApiError(`${mediaLabel}下载失败，请稍后重试`, response.status);
    blob = await response.blob();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error(`${mediaLabel}下载失败，请检查网络后重试`, { cause: error });
  }
  const type = blob.type.split(';')[0] ?? '';
  const video = kind === 'video';
  const extension = video ? (type === 'video/mp4' ? 'mp4' : undefined) : extensions[type];
  if (!extension || !blob.size)
    throw new Error(`${mediaLabel}下载失败，未获取到有效${mediaLabel}，请重试`);
  const defaultName = video ? '智宿AI视频' : '智宿AI原图';
  const base = (name ?? defaultName)
    .replace(video ? /\.mp4$/i : /\.(png|jpe?g|webp)$/i, '')
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, '_')
    .trim()
    .replace(/[. ]+$/g, '');
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `${base || defaultName}.${extension}`;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Give the browser time to start reading before releasing the Blob.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

export async function downloadMaterial(
  id: string,
  name?: string,
  kind: 'image' | 'video' = 'image',
): Promise<void> {
  const { url } = await api<AssetDownloadView>(`/materials/${encodeURIComponent(id)}/download`);
  await saveMedia(url, name, kind);
}
