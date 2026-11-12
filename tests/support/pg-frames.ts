// pglite-socket 0.0.20 forwards TCP chunks directly to the WASM protocol reader.
// TCP can split a large Bind message anywhere. Only pass complete pgwire messages.
export class PgFrames {
  private buffered = Buffer.alloc(0);
  push(chunk: Uint8Array): Uint8Array {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    let consumed = 0;
    while (this.buffered.length - consumed >= 5) {
      // Startup/SSL/cancel packets have no type byte; regular messages have one.
      const prefix = this.buffered[consumed] === 0 ? 0 : 1;
      const length = this.buffered.readUInt32BE(consumed + prefix);
      if (length < (prefix ? 4 : 8) || length > 16 * 1024 * 1024)
        throw new Error('Invalid test PostgreSQL protocol frame');
      const end = consumed + prefix + length;
      if (end > this.buffered.length) break;
      consumed = end;
    }
    const complete = this.buffered.subarray(0, consumed);
    this.buffered = this.buffered.subarray(consumed);
    return complete;
  }
}
