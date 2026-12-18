import { useEffect, useRef, useState } from 'react';
import TextAlign from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
  type JSONContent,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Alert, Button, Image, Input, InputNumber, Modal, Progress, Select, Space } from 'antd';
import { AnnouncementBodyView } from '../../../../../packages/announcement-ui/src/body';
import { getCsrfToken, messageOf } from '../../../../../packages/client/src';
import { handleImagePaste } from '../../../../../packages/client/src/clipboard-images';
import {
  announcementBodySchema,
  announcementFromText,
  announcementImages,
  announcementLinkSchema,
  visitAnnouncement,
  type AnnouncementBody,
  type AnnouncementImageAttributes,
  type AnnouncementNode,
} from '../../../../../packages/contracts/src/announcements';
import { AnnouncementImage, announcementAssetUrl } from './announcement-image';

type UploadTarget = { position: number; replaceId?: string };

function documentOf(editor: Editor): AnnouncementBody {
  return {
    schemaVersion: 1,
    doc: editor.getJSON() as AnnouncementBody['doc'],
  };
}

export function AnnouncementEditor({
  value,
  disabled,
  onChange,
  onBusyChange,
}: {
  value?: AnnouncementBody;
  disabled?: boolean;
  onChange(next: AnnouncementBody): void;
  onBusyChange(busy: boolean): void;
}) {
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number>();
  const [preview, setPreview] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [link, setLink] = useState<string>();
  const [linkError, setLinkError] = useState('');

  const mounted = useRef(true);
  const uploading = useRef(false);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const retry = useRef<{ file: File; target: UploadTarget } | null>(null);
  const handlers = useRef({ onChange, onBusyChange });
  handlers.current = { onChange, onBusyChange };
  const uploadHandler = useRef<(file: File, target: UploadTarget) => void>(() => undefined);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: {
          openOnClick: false,
          autolink: false,
          protocols: ['http', 'https'],
          defaultProtocol: 'https',
        },
      }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      Color,
      AnnouncementImage,
    ],
    content: (value ?? announcementFromText('')).doc as JSONContent,
    editable: !disabled,
    editorProps: {
      attributes: {
        class: 'announcement-rich-body announcement-editor-content',
        role: 'textbox',
        'aria-label': '正文',
        'aria-multiline': 'true',
      },
      handlePaste(view, event) {
        return handleImagePaste(event, ([file]) => {
          if (file) uploadHandler.current(file, { position: view.state.selection.from });
        });
      },
      handleDrop(view, event) {
        const file = event.dataTransfer?.files[0];
        if (!file) return false;
        event.preventDefault();
        const position =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from;
        uploadHandler.current(file, { position });
        return true;
      },
    },
    onUpdate({ editor: current }) {
      retry.current = null;
      handlers.current.onChange?.(documentOf(current));
    },
  });

  const current = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            body: documentOf(e),
            bold: e.isActive('bold'),
            italic: e.isActive('italic'),
            underline: e.isActive('underline'),
            strike: e.isActive('strike'),
            heading: e.isActive('heading', { level: 2 })
              ? 'h2'
              : e.isActive('heading', { level: 3 })
                ? 'h3'
                : 'p',
            bullet: e.isActive('bulletList'),
            ordered: e.isActive('orderedList'),
            quote: e.isActive('blockquote'),
            align:
              e.getAttributes('paragraph').textAlign ??
              e.getAttributes('heading').textAlign ??
              'left',
            image: e.isActive('image')
              ? (e.getAttributes('image') as AnnouncementImageAttributes)
              : null,
            color: e.getAttributes('textStyle').color as string | undefined,
            undo: e.can().undo(),
            redo: e.can().redo(),
          }
        : null,
  });

  const locked = Boolean(disabled || progress !== undefined);
  useEffect(() => {
    editor?.setEditable(!locked, false);
  }, [editor, locked]);
  useEffect(() => {
    if (editor && value && JSON.stringify(value.doc) !== JSON.stringify(editor.getJSON())) {
      editor.commands.setContent(value.doc as JSONContent, { emitUpdate: false });
    }
  }, [editor, value]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      xhrRef.current?.abort();
      if (uploading.current) handlers.current.onBusyChange(false);
    };
  }, []);

  async function upload(file: File, target: UploadTarget) {
    if (!editor || disabled || uploading.current || editor.isDestroyed) return;
    setError('');
    retry.current = null;
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 10 * 1024 * 1024
    ) {
      setError('请选择10MiB以内的JPEG、PNG或WebP图片');
      return;
    }
    if (!target.replaceId && announcementImages(documentOf(editor)).length >= 20) {
      setError('每篇最多20张图片');
      return;
    }
    retry.current = { file, target };
    uploading.current = true;
    editor.setEditable(false, false);
    handlers.current.onBusyChange(true);
    setProgress(0);
    try {
      const token = await getCsrfToken();
      if (!mounted.current || editor.isDestroyed) return;
      const id = await new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;
        xhr.open('POST', '/api/v1/admin/announcements/assets');
        xhr.timeout = 60000;
        xhr.setRequestHeader('x-csrf-token', token);
        xhr.upload.onprogress = (event) => {
          if (mounted.current && event.lengthComputable)
            setProgress(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error('图片上传中断，请重试'));
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText) as { id?: unknown; message?: unknown };
            if (xhr.status >= 200 && xhr.status < 300 && typeof data.id === 'string')
              resolve(data.id);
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
      if (!mounted.current || editor.isDestroyed) return;
      if (target.replaceId) {
        const previous = editor.state.doc.nodeAt(target.position);
        if (previous?.type.name !== 'image' || previous.attrs.assetId !== target.replaceId)
          throw new Error('原图片位置已变化，请重新选择替换');
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(target.position, undefined, {
            ...previous.attrs,
            assetId: id,
          }),
        );
      } else {
        editor
          .chain()
          .focus()
          .insertContentAt(target.position, [
            {
              type: 'image',
              attrs: { assetId: id, width: 100, align: 'center', caption: '', alt: '' },
            },
            { type: 'paragraph' },
          ])
          .run();
      }
      retry.current = null;
    } catch (cause) {
      if (mounted.current) setError(messageOf(cause));
    } finally {
      uploading.current = false;
      xhrRef.current = null;
      if (mounted.current) {
        setProgress(undefined);
        handlers.current.onBusyChange(false);
        editor.setEditable(!disabled, false);
      }
    }
  }

  uploadHandler.current = (file, target) => {
    void upload(file, target);
  };

  if (!editor || !current) return null;

  let chars = 0;
  visitAnnouncement(current.body, (node: AnnouncementNode) => {
    if (node.type === 'text') chars += Array.from(node.text).length;
  });
  const images = announcementImages(current.body).length;
  const image = current.image;
  const updateImage = (attrs: Partial<AnnouncementImageAttributes>) =>
    editor.chain().updateAttributes('image', attrs).run();

  const picker = (replace = false) => (
    <label
      className="announcement-image-picker"
      aria-disabled={locked || (!replace && images >= 20)}
    >
      {replace ? '替换图片' : '插入图片'}
      <input
        type="file"
        aria-label={replace ? '替换正文图片' : '上传正文图片'}
        accept="image/jpeg,image/png,image/webp"
        disabled={locked || (!replace && images >= 20)}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file)
            void upload(file, {
              position: editor.state.selection.from,
              ...(replace && image ? { replaceId: image.assetId } : {}),
            });
        }}
      />
    </label>
  );

  const toggle = (label: string, active: boolean, action: () => void) => (
    <Button
      size="small"
      disabled={locked}
      aria-label={label}
      aria-pressed={active}
      type={active ? 'primary' : 'default'}
      onClick={action}
    >
      {label}
    </Button>
  );

  return (
    <div className="announcement-editor">
      <div className="announcement-editor-toolbar" role="toolbar" aria-label="正文格式">
        <Select
          virtual={false}
          aria-label="段落样式"
          value={current.heading}
          disabled={locked}
          style={{ width: 100 }}
          size="small"
          options={[
            { value: 'p', label: '正文' },
            { value: 'h2', label: '二级标题' },
            { value: 'h3', label: '三级标题' },
          ]}
          onChange={(val) =>
            val === 'p'
              ? editor.chain().focus().setParagraph().run()
              : editor
                  .chain()
                  .focus()
                  .toggleHeading({ level: val === 'h2' ? 2 : 3 })
                  .run()
          }
        />
        {toggle('加粗', current.bold, () => editor.chain().focus().toggleBold().run())}
        {toggle('斜体', current.italic, () => editor.chain().focus().toggleItalic().run())}
        {toggle('下划线', current.underline, () => editor.chain().focus().toggleUnderline().run())}
        {toggle('删除线', current.strike, () => editor.chain().focus().toggleStrike().run())}
        <label className="announcement-color-picker">
          文字颜色
          <input
            type="color"
            aria-label="文字颜色"
            disabled={locked}
            value={current.color?.startsWith('#') ? current.color : '#171717'}
            onChange={(event) => editor.chain().focus().setColor(event.target.value).run()}
          />
        </label>
        <Button
          size="small"
          disabled={locked}
          onClick={() => editor.chain().focus().unsetColor().run()}
        >
          清除颜色
        </Button>
        <Button
          size="small"
          disabled={locked}
          onClick={() => {
            setLinkError('');
            setLink(editor.getAttributes('link').href ?? '');
          }}
        >
          链接
        </Button>
        {toggle('无序列表', current.bullet, () => editor.chain().focus().toggleBulletList().run())}
        {toggle('有序列表', current.ordered, () =>
          editor.chain().focus().toggleOrderedList().run(),
        )}
        {toggle('引用', current.quote, () => editor.chain().focus().toggleBlockquote().run())}
        <Select
          virtual={false}
          aria-label="文字对齐"
          size="small"
          disabled={locked || Boolean(image)}
          value={current.align}
          style={{ width: 100 }}
          options={[
            { value: 'left', label: '居左' },
            { value: 'center', label: '居中' },
            { value: 'right', label: '居右' },
            { value: 'justify', label: '两端对齐' },
          ]}
          onChange={(align) => editor.chain().focus().setTextAlign(align).run()}
        />
        {picker()}
        <Button
          size="small"
          disabled={locked || !current.undo}
          onClick={() => editor.chain().focus().undo().run()}
        >
          撤销
        </Button>
        <Button
          size="small"
          disabled={locked || !current.redo}
          onClick={() => editor.chain().focus().redo().run()}
        >
          重做
        </Button>
        <Button
          size="small"
          disabled={locked}
          onClick={() => {
            const parsed = announcementBodySchema.safeParse(current.body);
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? '请检查正文内容');
              return;
            }
            setPreview(true);
          }}
        >
          预览正文
        </Button>
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            retry.current && (
              <Button
                size="small"
                disabled={locked}
                onClick={() => {
                  if (retry.current) void upload(retry.current.file, retry.current.target);
                }}
              >
                重试上传
              </Button>
            )
          }
        />
      )}

      {progress !== undefined && (
        <div role="status" aria-label="图片上传进度">
          <Progress percent={progress} />
          <span className="secondary-text">
            {progress === 100 ? '图片处理中…' : '正在上传图片…'}
          </span>
        </div>
      )}

      <EditorContent editor={editor} />

      {image && (
        <section className="announcement-image-settings" aria-label="所选图片设置">
          <Space wrap>
            <label>
              图片宽度{' '}
              <InputNumber
                aria-label="图片宽度百分比"
                min={10}
                max={100}
                precision={0}
                value={image.width}
                disabled={locked}
                onChange={(width) => {
                  if (width) updateImage({ width });
                }}
                addonAfter="%"
              />
            </label>
            <Select
              virtual={false}
              aria-label="图片对齐"
              value={image.align}
              disabled={locked}
              style={{ width: 100 }}
              options={[
                { value: 'left', label: '居左' },
                { value: 'center', label: '居中' },
                { value: 'right', label: '居右' },
              ]}
              onChange={(align) => updateImage({ align })}
            />
            {picker(true)}
            <Button
              danger
              disabled={locked}
              onClick={() => editor.chain().focus().deleteSelection().run()}
            >
              删除图片
            </Button>
          </Space>
          <Input
            aria-label="图片说明"
            placeholder="图片说明（可选）"
            maxLength={200}
            value={image.caption}
            disabled={locked}
            onChange={(event) => updateImage({ caption: event.target.value })}
          />
          <Input
            aria-label="图片替代文字"
            placeholder="图片替代文字（可选，用于无法显示图片时）"
            maxLength={200}
            value={image.alt}
            disabled={locked}
            onChange={(event) => updateImage({ alt: event.target.value })}
          />
        </section>
      )}

      <p className={'secondary-text' + (chars > 5000 ? ' announcement-limit-error' : '')}>
        {chars} / 5000 字 · {images} / 20 张图片 · 单张10MiB，可粘贴或拖入图片。
      </p>

      <Modal
        title="正文预览"
        open={preview}
        onCancel={() => setPreview(false)}
        footer={<Button onClick={() => setPreview(false)}>关闭预览</Button>}
        width={820}
      >
        <Space className="announcement-preview-controls">
          <Button aria-pressed={!mobile} onClick={() => setMobile(false)}>
            电脑预览
          </Button>
          <Button aria-pressed={mobile} onClick={() => setMobile(true)}>
            手机预览
          </Button>
        </Space>
        <div className={'announcement-body-preview' + (mobile ? ' is-mobile' : '')}>
          <Image.PreviewGroup>
            <AnnouncementBodyView
              body={current.body}
              renderImage={(attrs: AnnouncementImageAttributes) => (
                <Image
                  width="100%"
                  src={announcementAssetUrl(attrs.assetId)}
                  alt={attrs.alt || attrs.caption || '正文图片'}
                />
              )}
            />
          </Image.PreviewGroup>
        </div>
      </Modal>

      <Modal
        title="设置链接"
        open={link !== undefined}
        onCancel={() => setLink(undefined)}
        onOk={() => {
          if (!link?.trim()) {
            editor.chain().focus().extendMarkRange('link').unsetLink().run();
            setLink(undefined);
            return;
          }
          const parsed = announcementLinkSchema.safeParse(link.trim());
          if (!parsed.success) {
            setLinkError(parsed.error.issues[0]?.message ?? '请输入有效链接');
            return;
          }
          editor.chain().focus().extendMarkRange('link').setLink({ href: parsed.data }).run();
          setLink(undefined);
        }}
        okText="应用链接"
      >
        <Input
          aria-label="链接地址"
          placeholder="https://…（留空移除链接）"
          value={link}
          maxLength={2048}
          onChange={(event) => setLink(event.target.value)}
        />
        {linkError && <p role="alert">{linkError}</p>}
      </Modal>
    </div>
  );
}
