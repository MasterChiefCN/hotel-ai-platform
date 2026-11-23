import { useEffect } from 'react';
import { Button } from 'antd';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  serializeVisualDisclaimer,
  visualDisclaimerParts,
  type VisualDisclaimerPart,
} from '../../../../../packages/contracts/src/visual-disclaimer';
import './disclaimer-editor.css';

const extensions = [
  StarterKit.configure({
    blockquote: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    underline: false,
  }),
];

function disclaimerDocument(value: string): JSONContent {
  const paragraphs: JSONContent[][] = [[]];
  for (const part of visualDisclaimerParts(value)) {
    part.text.split(/\r\n?|\n/).forEach((line, index) => {
      if (index > 0) paragraphs.push([]);
      if (line) {
        paragraphs.at(-1)!.push({
          type: 'text',
          text: line,
          ...(part.bold ? { marks: [{ type: 'bold' }] } : {}),
        });
      }
    });
  }
  return {
    type: 'doc',
    content: paragraphs.map((content) => ({ type: 'paragraph', content })),
  };
}

function disclaimerValue(doc: JSONContent) {
  const parts: VisualDisclaimerPart[] = [];
  doc.content?.forEach((paragraph, index) => {
    if (index > 0) parts.push({ text: '\n' });
    for (const node of paragraph.content ?? []) {
      if (node.type === 'hardBreak') parts.push({ text: '\n' });
      if (node.text) {
        parts.push({
          text: node.text,
          ...(node.marks?.some((mark) => mark.type === 'bold') ? { bold: true } : {}),
        });
      }
    }
  });
  return serializeVisualDisclaimer(parts);
}

export function DisclaimerEditor({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange(value: string): void;
}) {
  const editor = useEditor({
    extensions,
    content: disclaimerDocument(value),
    editable: !disabled,
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: {
        class: 'visual-disclaimer-content',
        role: 'textbox',
        'aria-label': '声明正文',
        'aria-multiline': 'true',
        'aria-required': 'true',
      },
    },
    onUpdate({ editor }) {
      onChange(disclaimerValue(editor.getJSON()));
    },
  });
  const bold = useEditorState({
    editor,
    selector: ({ editor }) => Boolean(editor?.isActive('bold')),
  });
  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  return (
    <div className="visual-disclaimer-editor">
      <div className="visual-disclaimer-toolbar">
        <Button
          size="small"
          type={bold ? 'primary' : 'default'}
          aria-pressed={Boolean(bold)}
          disabled={disabled || !editor}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          加粗
        </Button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
