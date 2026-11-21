import { useState, type DragEvent } from 'react';
import { Icon } from '../icons';

export function MediaDropzone({
  ariaLabel,
  accept = 'image/png,image/jpeg,image/webp',
  disabled = false,
  title = '点击或拖拽上传图片',
  hint,
  fileName,
  onFile,
}: {
  ariaLabel: string;
  accept?: string;
  disabled?: boolean;
  title?: string;
  hint?: string;
  fileName?: string;
  onFile: (file: File) => void;
}) {
  const [dragging, setDragging] = useState(false);

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const file = event.dataTransfer.files?.[0];
    if (file) onFile(file);
  }

  return (
    <label
      className={`media-dropzone${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <input
        type="file"
        aria-label={ariaLabel}
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
      <Icon name="upload" size={16} />
      <span className="media-dropzone-text">
        <strong>{fileName || title}</strong>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}
