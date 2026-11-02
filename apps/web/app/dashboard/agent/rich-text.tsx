import { Fragment, type ReactNode } from 'react';
import type { SearchSource } from '../../../../../packages/contracts/src/agent';

function Inline({ text, sources }: { text: string; sources: SearchSource[] }) {
  return (
    <>
      {text
        .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https:\/\/[^\s)]+\)|\[\d{1,4}\])/g)
        .map((part, i) => {
          if (part.startsWith('**') && part.endsWith('**'))
            return <strong key={i}>{part.slice(2, -2)}</strong>;
          if (part.startsWith('`') && part.endsWith('`'))
            return <code key={i}>{part.slice(1, -1)}</code>;
          const citation = /^\[(\d+)\]$/.exec(part);
          const source = citation && sources.find((s) => s.number === Number(citation[1]));
          if (source)
            return (
              <a
                key={i}
                className="agent-citation"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                title={source.title}
                aria-label={'来源 ' + source.number + '：' + source.title}
              >
                {part}
              </a>
            );
          const link = /^\[([^\]]+)\]\((https:\/\/.+)\)$/.exec(part);
          if (link) {
            try {
              const url = new URL(link[2]!);
              if (url.protocol === 'https:' && !url.username && !url.password)
                return (
                  <a key={i} href={url.href} target="_blank" rel="noopener noreferrer">
                    {link[1]}
                  </a>
                );
            } catch {
              /* Malformed links remain text. */
            }
          }
          return <Fragment key={i}>{part}</Fragment>;
        })}
    </>
  );
}

// A deliberately small Markdown subset: React escapes all source text; raw HTML is never evaluated.
export default function RichText({
  text,
  sources = [],
}: {
  text: string;
  sources?: SearchSource[];
}) {
  const lines = text.replace(/\r\n/g, '\n').split('\n'),
    blocks: ReactNode[] = [];
  const inline = (value: string) => <Inline text={value} sources={sources} />;
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const content: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) content.push(lines[i++]!);
      if (i < lines.length) i++;
      blocks.push(
        <pre key={blocks.length}>
          <code>{content.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push(
        heading[1]!.length < 3 ? (
          <h3 key={blocks.length}>{inline(heading[2]!)}</h3>
        ) : (
          <h4 key={blocks.length}>{inline(heading[2]!)}</h4>
        ),
      );
      i++;
      continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      const headers = cells(line),
        rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|'))
        rows.push(cells(lines[i++]!));
      blocks.push(
        <div className="agent-markdown-table" key={blocks.length}>
          <table>
            <thead>
              <tr>
                {headers.map((h, n) => (
                  <th key={n}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {headers.map((_, c) => (
                    <td key={c}>{inline(r[c] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const list = /^(\s*)([-*+] |\d+[.)] )(.+)$/.exec(line);
    if (list) {
      const ordered = /^\d/.test(list[2]!),
        items: ReactNode[] = [];
      while (i < lines.length) {
        const item = /^\s*([-*+] |\d+[.)] )(.+)$/.exec(lines[i]!);
        if (!item || /^\d/.test(item[1]!) !== ordered) break;
        items.push(<li key={i}>{inline(item[2]!)}</li>);
        i++;
      }
      blocks.push(
        ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>,
      );
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={blocks.length} />);
      i++;
      continue;
    }
    const paragraph = [line];
    i++;
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^(#{1,6}\s|```|\s*[-*+] |\s*\d+[.)] )/.test(lines[i]!)
    ) {
      if (lines[i]!.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) break;
      paragraph.push(lines[i++]!);
    }
    blocks.push(<p key={blocks.length}>{inline(paragraph.join('\n'))}</p>);
  }
  return <div className="agent-rich-text">{blocks}</div>;
}
