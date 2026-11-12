import { describe, expect, it } from 'vitest';
import { PgFrames } from '../support/pg-frames';
function message(type: string, payload: Buffer) {
  const header = Buffer.alloc(5);
  header.write(type, 0);
  header.writeUInt32BE(payload.length + 4, 1);
  return Buffer.concat([header, payload]);
}
describe('PGlite test pgwire framing', () => {
  it('retains a split startup packet and separates coalesced messages without changing bytes', () => {
    const startup = Buffer.alloc(8);
    startup.writeUInt32BE(8, 0);
    startup.writeUInt32BE(196608, 4);
    const frame = new PgFrames();
    expect(frame.push(startup.subarray(0, 3))).toHaveLength(0);
    expect(Buffer.from(frame.push(startup.subarray(3)))).toEqual(startup);
    const query = message('Q', Buffer.from('SELECT 1\0'));
    const sync = message('S', Buffer.alloc(0));
    expect(Buffer.from(frame.push(Buffer.concat([query, sync])))).toEqual(
      Buffer.concat([query, sync]),
    );
  });
  it('buffers large Unicode Bind payloads across deterministic TCP fragmentation boundaries', () => {
    const bind = message('B', Buffer.from('中文长对话'.repeat(12000)));
    const sync = message('S', Buffer.alloc(0));
    const frame = new PgFrames();
    expect(frame.push(bind.subarray(0, 2))).toHaveLength(0);
    expect(frame.push(bind.subarray(2, 65536))).toHaveLength(0);
    expect(frame.push(bind.subarray(65536, bind.length - 1))).toHaveLength(0);
    expect(Buffer.from(frame.push(Buffer.concat([bind.subarray(-1), sync])))).toEqual(
      Buffer.concat([bind, sync]),
    );
  });
});
