import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from 'react';
import {
  handleImagePaste,
  type ImagePasteEvent,
} from '../../../../../packages/client/src/clipboard-images';
import { Icon } from '../icons';

type MediaDropzoneProps = {
  id?: string;
  ariaLabel: string;
  accept?: string;
  disabled?: boolean;
  title?: string;
  hint?: string;
  fileName?: string;
} & (
  | { multiple?: false; onFile: (file: File) => void }
  | {
      multiple: true;
      onFiles: (files: File[]) => void;
    }
);

export function MediaDropzone(props: MediaDropzoneProps) {
  const {
    id,
    ariaLabel,
    accept = 'image/png,image/jpeg,image/webp',
    disabled = false,
    title = '上传图片',
    hint,
    fileName,
    multiple,
  } = props;
  const [dragging, setDragging] = useState(false);
  const area = useRef<HTMLDivElement>(null);

  function selectFiles(files: ArrayLike<File>) {
    if (disabled || !files[0]) return;
    if (props.multiple) props.onFiles(Array.from(files));
    else props.onFile(files[0]);
  }

  function pasteImage(event: ImagePasteEvent) {
    if (disabled) return;
    handleImagePaste(event, selectFiles);
  }

  // Let the focused control handle the paste before checking the hovered upload area.
  const pasteOnHover = useEffectEvent((event: ClipboardEvent) => {
    if (
      !area.current?.matches(':hover') ||
      document.activeElement?.closest(
        '.media-dropzone, input, textarea, [contenteditable]:not([contenteditable="false"])',
      )
    ) {
      return;
    }
    pasteImage(event);
  });

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => pasteOnHover(event);
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    selectFiles(event.dataTransfer.files);
  }

  return (
    <div
      ref={area}
      tabIndex={disabled ? undefined : -1}
      className={`media-dropzone${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onPaste={pasteImage}
    >
      <Icon name="upload" size={16} />
      <span className="media-dropzone-text">
        <strong>{fileName || title}</strong>
        <small>{hint ? `${hint} · ` : ''}拖拽或粘贴图片到此处</small>
      </span>
      <label className="media-dropzone-select">
        <span>选择文件</span>
        <input
          id={id}
          type="file"
          aria-label={ariaLabel}
          accept={accept}
          disabled={disabled}
          multiple={multiple}
          onChange={(event) => {
            const input = event.currentTarget;
            selectFiles(input.files ?? []);
            input.value = '';
          }}
        />
      </label>
    </div>
  );
}
