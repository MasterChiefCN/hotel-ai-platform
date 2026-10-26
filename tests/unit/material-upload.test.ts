import { afterEach, expect, it, vi } from 'vitest';
import { uploadMaterial } from '../../packages/client/src/materials';

afterEach(() => vi.unstubAllGlobals());

it('上传进度来自实际传输，传输完成仍等待服务端保存结果，失败保留原始错误', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ csrfToken: 'upload-fixture' })),
  );
  const requests: TestUpload[] = [];
  class TestUpload {
    upload: { onprogress?: (e: object) => void; onload?: () => void } = {};
    timeout = 0;
    status = 201;
    responseText = JSON.stringify({ id: 'material-fixture' });
    onload?: () => void;
    open() {}
    setRequestHeader() {}
    send() {
      requests.push(this);
    }
  }
  vi.stubGlobal('XMLHttpRequest', TestUpload);
  const progress = vi.fn();
  const settled = vi.fn();
  const file = new File(['image-fixture'], 'image.png', { type: 'image/png' });
  const result = uploadMaterial(file, progress).then(settled);
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  const request = requests[0]!;
  request.upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 0 });
  request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 0 });
  expect(progress).not.toHaveBeenCalled();
  request.upload.onprogress?.({ lengthComputable: true, loaded: 37, total: 100 });
  expect(progress).toHaveBeenLastCalledWith(37);
  request.upload.onprogress?.({ lengthComputable: true, loaded: 999, total: 1000 });
  expect(progress).toHaveBeenLastCalledWith(99);
  request.upload.onload?.();
  expect(progress).toHaveBeenLastCalledWith(100);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  request.onload?.();
  await result;
  expect(settled).toHaveBeenCalledWith({ id: 'material-fixture' });

  const failed = uploadMaterial(file, vi.fn());
  const rejection = expect(failed).rejects.toMatchObject({ status: 409, message: '素材空间不足' });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  const denied = requests[1]!;
  denied.upload.onload?.();
  denied.status = 409;
  denied.responseText = JSON.stringify({ message: '素材空间不足' });
  denied.onload?.();
  await rejection;
});
