// 仅解析本机 Nodemailer 测试邮件的 MIME 树，不用于处理外部邮件。
export function readTestMail(raw: string) {
  const result = {
    text: '',
    html: '',
    images: [] as { cid: string; type: string; base64: string }[],
  };
  function read(part: string) {
    const split = part.indexOf('\r\n\r\n');
    if (split < 0) return;
    const headers = part.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
    const body = part.slice(split + 4);
    const contentType = headers.match(/^Content-Type:\s*([^\r\n]+)/im)?.[1] ?? 'text/plain';
    if (/^multipart\//i.test(contentType)) {
      const boundary = contentType.match(/boundary="([^"]+)"/i)?.[1];
      if (!boundary) throw new Error('Test MIME boundary missing');
      for (const child of body.split(`--${boundary}`).slice(1, -1))
        read(child.replace(/^\r\n/, ''));
      return;
    }
    const buffer = /Content-Transfer-Encoding: base64/i.test(headers)
      ? Buffer.from(body.replace(/\s/g, ''), 'base64')
      : Buffer.from(
          body
            .replace(/=\r\n/g, '')
            .replace(/=([a-f0-9]{2})/gi, (_match, hex: string) =>
              String.fromCharCode(parseInt(hex, 16)),
            ),
          'binary',
        );
    if (/^text\/plain\b/i.test(contentType)) result.text += buffer.toString('utf8').trimEnd();
    if (/^text\/html\b/i.test(contentType)) result.html += buffer.toString('utf8').trimEnd();
    const cid = headers.match(/^Content-ID:\s*<([^>]+)>/im)?.[1];
    if (cid)
      result.images.push({
        cid,
        type: contentType.split(';')[0]!,
        base64: buffer.toString('base64'),
      });
  }
  read(raw);
  return result;
}
