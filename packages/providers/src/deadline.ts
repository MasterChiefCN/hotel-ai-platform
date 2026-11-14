export interface StreamTimeouts {
  connectMs: number;
  idleMs: number;
  progressMs: number;
  totalMs: number;
}

// Transport heartbeats prove connectivity; only model output proves generation progress.
export function textStreamTimeouts(channelTimeoutMs: number): StreamTimeouts {
  return {
    connectMs: Math.min(channelTimeoutMs, 15000),
    idleMs: Math.max(channelTimeoutMs, 120000),
    progressMs: Math.max(channelTimeoutMs, 300000),
    totalMs: 1200000,
  };
}

export class RequestDeadline {
  private readonly controller = new AbortController();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly externalAbort = () => this.abort('REQUEST_INTERRUPTED');
  private established = false;
  code = 'TIMEOUT';
  readonly signal = this.controller.signal;

  constructor(
    timeoutMs: number,
    private readonly streaming?: StreamTimeouts,
    private readonly externalSignal?: AbortSignal,
  ) {
    this.arm(
      'total',
      streaming?.totalMs ?? timeoutMs,
      streaming ? 'STREAM_TOTAL_TIMEOUT' : 'TIMEOUT',
    );
    if (streaming) this.arm('connect', streaming.connectMs, 'TIMEOUT');
    if (externalSignal?.aborted) this.externalAbort();
    else externalSignal?.addEventListener('abort', this.externalAbort, { once: true });
  }

  private arm(key: string, ms: number, code: string) {
    clearTimeout(this.timers.get(key));
    const timer = setTimeout(() => this.abort(code), ms);
    timer.unref?.();
    this.timers.set(key, timer);
  }

  private abort(code: string) {
    if (this.signal.aborted) return;
    this.code = code;
    this.controller.abort();
    this.dispose();
  }

  connected() {
    if (this.established) return;
    this.established = true;
    clearTimeout(this.timers.get('connect'));
    if (!this.streaming || this.signal.aborted) return;
    this.received();
    this.progress();
  }

  received() {
    if (this.streaming && !this.signal.aborted)
      this.arm('idle', this.streaming.idleMs, 'STREAM_IDLE_TIMEOUT');
  }

  progress() {
    if (this.streaming && !this.signal.aborted)
      this.arm('progress', this.streaming.progressMs, 'STREAM_PROGRESS_TIMEOUT');
  }

  dispose() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.externalSignal?.removeEventListener('abort', this.externalAbort);
  }
}
