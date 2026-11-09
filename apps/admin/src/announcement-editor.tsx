import { useRef, useState } from 'react';
import { Alert, Button, Image, Input, Modal, Progress, Space } from 'antd';
import { getCsrfToken, messageOf } from '../../../packages/client/src';
import type { AnnouncementBlock } from '../../../packages/contracts/src/announcements';

export default function AnnouncementEditor({
  value = [],
  onChange,
  disabled,
  onBusyChange,
}: {
  value?: AnnouncementBlock[];
  onChange?: (blocks: AnnouncementBlock[]) => void;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
  const retry = useRef<{ file: File; index: number; replace: boolean } | null>(null);
  const uploading = useRef(false);
  const locked = disabled || progress !== undefined;
  const images = value.filter((b) => b.type === 'image').length;
  const imageUrl = (id: string) => '/api/v1/admin/announcements/assets/' + id;
  const change = (blocks: AnnouncementBlock[]) => {
    setError('');
    retry.current = null;
    onChange?.(blocks);
  };
  const update = (index: number, block: AnnouncementBlock) =>
    change(value.map((b, i) => (i === index ? block : b)));
  const insert = (index: number, block: AnnouncementBlock) =>
    change([...value.slice(0, index), block, ...value.slice(index)]);
  function move(index: number, direction: number) {
    const next = [...value];
    [next[index], next[index + direction]] = [next[index + direction]!, next[index]!];
    change(next);
  }
  async function upload(file: File, index: number, replace = false) {
    if (disabled || uploading.current) return;
    retry.current = { file, index, replace };
    setError('');
    if (!file.size || file.size > 10 * 1024 * 1024) {
      setError('图片不能超过10MiB');
      return;
    }
    if ((!replace && images >= 20) || (!replace && value.length >= 100)) {
      setError('每篇最多20张图片和100个段落');
      return;
    }
    uploading.current = true;
    onBusyChange(true);
    setProgress(0);
    try {
      const token = await getCsrfToken();
      const result = await new Promise<{ id: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/v1/admin/announcements/assets');
        xhr.timeout = 60000;
        xhr.setRequestHeader('x-csrf-token', token);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onerror = xhr.ontimeout = () => reject(new Error('图片上传中断，请重试'));
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText) as { id?: unknown; message?: unknown };
            if (xhr.status >= 200 && xhr.status < 300 && typeof data.id === 'string')
              resolve({ id: data.id });
            else
              reject(new Error(typeof data.message === 'string' ? data.message : '图片上传失败'));
          } catch {
            reject(new Error('图片上传失败'));
          }
        };
        const data = new FormData();
        data.append('file', file);
        xhr.send(data);
      });
      const block: AnnouncementBlock = {
        type: 'image',
        assetId: result.id,
        caption: replace && value[index]?.type === 'image' ? value[index].caption : '',
      };
      if (replace) update(index, block);
      else insert(index, block);
      retry.current = null;
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      uploading.current = false;
      setProgress(undefined);
      onBusyChange(false);
    }
  }
  const picker = (label: string, index: number, replace = false) => (
    <label
      className="announcement-image-picker"
      aria-disabled={locked || (!replace && images >= 20)}
    >
      {label.replace(/\d+$/, '')}
      <input
        type="file"
        aria-label={label}
        accept="image/jpeg,image/png,image/webp"
        disabled={locked || (!replace && images >= 20)}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file, index, replace);
        }}
      />
    </label>
  );
  return (
    <div
      className="announcement-editor"
      onPaste={(event) => {
        const file = event.clipboardData.files[0];
        if (file) {
          event.preventDefault();
          const element = (event.target as HTMLElement).closest<HTMLElement>('[data-block-index]');
          void upload(file, element ? Number(element.dataset.blockIndex) + 1 : value.length);
        }
      }}
    >
      <Space wrap>
        <Button
          disabled={locked || value.length >= 100}
          onClick={() => insert(value.length, { type: 'text', text: '' })}
        >
          添加文字
        </Button>
        {picker('上传正文图片', value.length)}
        <Button disabled={progress !== undefined} onClick={() => setPreview(true)}>
          预览正文
        </Button>
      </Space>
      <p className="secondary-text">
        文字最多5000字，图片最多20张，单张10MiB。可粘贴图片，并在段落之间插入或调整顺序。
      </p>
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button
              size="small"
              disabled={locked}
              onClick={() => {
                if (retry.current)
                  void upload(retry.current.file, retry.current.index, retry.current.replace);
              }}
            >
              重试上传
            </Button>
          }
        />
      )}
      {progress !== undefined && <Progress percent={progress} />}
      {value.map((block, index) => (
        <section
          className="announcement-editor-block"
          key={index}
          data-block-index={index}
          aria-label={'正文段落' + (index + 1)}
        >
          {block.type === 'text' ? (
            <Input.TextArea
              aria-label={'正文文字' + (index + 1)}
              value={block.text}
              disabled={locked}
              autoSize={{ minRows: 3, maxRows: 15 }}
              maxLength={5000}
              onChange={(event) => update(index, { ...block, text: event.target.value })}
            />
          ) : (
            <>
              <Image
                src={imageUrl(block.assetId)}
                alt={block.caption || '正文图片' + (index + 1)}
              />
              <Input
                aria-label={'图片说明' + (index + 1)}
                placeholder="图片说明（可选）"
                maxLength={200}
                value={block.caption}
                disabled={locked}
                onChange={(event) => update(index, { ...block, caption: event.target.value })}
              />
            </>
          )}
          <Space wrap>
            <Button size="small" disabled={locked || index === 0} onClick={() => move(index, -1)}>
              上移
            </Button>
            <Button
              size="small"
              disabled={locked || index === value.length - 1}
              onClick={() => move(index, 1)}
            >
              下移
            </Button>
            <Button
              size="small"
              disabled={locked || value.length >= 100}
              onClick={() => insert(index + 1, { type: 'text', text: '' })}
            >
              下方添加文字
            </Button>
            {picker('下方插入图片' + (index + 1), index + 1)}
            {block.type === 'image' && picker('替换图片' + (index + 1), index, true)}
            <Button
              size="small"
              danger
              disabled={locked}
              onClick={() => change(value.filter((_, i) => i !== index))}
            >
              删除段落
            </Button>
          </Space>
        </section>
      ))}
      <Modal
        title="正文预览"
        open={preview}
        onCancel={() => setPreview(false)}
        footer={<Button onClick={() => setPreview(false)}>关闭预览</Button>}
        width={760}
      >
        <div className="announcement-body-preview">
          <Image.PreviewGroup>
            {value.map((block, index) =>
              block.type === 'text' ? (
                <p key={index}>{block.text}</p>
              ) : (
                <figure key={index}>
                  <Image src={imageUrl(block.assetId)} alt={block.caption || '正文图片'} />
                  <figcaption>{block.caption}</figcaption>
                </figure>
              ),
            )}
          </Image.PreviewGroup>
        </div>
      </Modal>
    </div>
  );
}
