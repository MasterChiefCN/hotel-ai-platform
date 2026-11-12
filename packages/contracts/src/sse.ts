// 可同时用于服务端上游和浏览器；支持跨数据块、CRLF、多行 data 和心跳注释。
export class SseParser {
  private pending = '';
  constructor(
    private readonly consume: (data: string) => void,
    private readonly maxFrameChars: number | null = null,
  ) {}
  push(text: string) {
    this.pending += text;
    if (this.maxFrameChars !== null && this.pending.length > this.maxFrameChars)
      throw new Error('SSE_FRAME_TOO_LARGE');
    let match: RegExpExecArray | null;
    while ((match = /\r?\n\r?\n/.exec(this.pending))) {
      const frame = this.pending.slice(0, match.index);
      this.pending = this.pending.slice(match.index + match[0].length);
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) this.consume(data);
    }
  }
}
