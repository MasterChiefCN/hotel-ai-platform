import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestDeadline, textStreamTimeouts } from '../../packages/providers/src/deadline';
import { chatChunkSchema, hasChatProgress } from '../../packages/providers/src/chat';
import { maintainLease } from '../../packages/generation/src/lease';

afterEach(() => vi.useRealTimers());

describe('思考模型的连接、有效进度与总时限', () => {
  it('思考、正文和工具参数是有效进度，角色和空分块不是', () => {
    for (const delta of [
      { reasoning_content: '思考' },
      { reasoning: '思考' },
      { content: '正文' },
      { tool_calls: [{ function: { arguments: '{' } }] },
    ])
      expect(hasChatProgress(chatChunkSchema.parse({ choices: [{ delta }] }))).toBe(true);
    for (const delta of [
      { role: 'assistant' },
      { reasoning_content: '' },
      { content: null },
      { tool_calls: [] },
      { tool_calls: [{}] },
    ])
      expect(hasChatProgress(chatChunkSchema.parse({ choices: [{ delta }] }))).toBe(false);
    expect(
      hasChatProgress(
        chatChunkSchema.parse({ choices: [{ index: 1, delta: { content: '旁支' } }] }),
      ),
    ).toBe(false);
  });

  it('连续思考超过原180秒总时限仍然保持连接', () => {
    vi.useFakeTimers();
    const deadline = new RequestDeadline(60000, textStreamTimeouts(60000));
    deadline.connected();
    for (let i = 0; i < 7; i++) {
      vi.advanceTimersByTime(60000);
      deadline.received();
      deadline.progress();
    }
    expect(deadline.signal.aborted).toBe(false);
    deadline.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('只有保活心跳时，五分钟无模型进度会结束；空事件不能无限续命', () => {
    vi.useFakeTimers();
    const deadline = new RequestDeadline(60000, textStreamTimeouts(60000));
    deadline.connected();
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10000);
      deadline.received();
    }
    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.code).toBe('STREAM_PROGRESS_TIMEOUT');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('完全无字节时触发空闲超时，连续输出也不能越过二十分钟总上限', () => {
    vi.useFakeTimers();
    const idle = new RequestDeadline(60000, textStreamTimeouts(60000));
    idle.connected();
    vi.advanceTimersByTime(120000);
    expect(idle.code).toBe('STREAM_IDLE_TIMEOUT');
    const total = new RequestDeadline(60000, textStreamTimeouts(60000));
    total.connected();
    for (let i = 0; i < 120; i++) {
      vi.advanceTimersByTime(10000);
      total.received();
      total.progress();
    }
    expect(total.signal.aborted).toBe(true);
    expect(total.code).toBe('STREAM_TOTAL_TIMEOUT');
  });

  it('连接超时覆盖尚未返回响应头的请求，丢失执行权可主动中断', () => {
    vi.useFakeTimers();
    const deadline = new RequestDeadline(60000, textStreamTimeouts(60000));
    vi.advanceTimersByTime(15000);
    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.code).toBe('TIMEOUT');
    const external = new AbortController();
    const active = new RequestDeadline(60000, textStreamTimeouts(60000), external.signal);
    external.abort();
    expect(active.signal.aborted).toBe(true);
    expect(active.code).toBe('REQUEST_INTERRUPTED');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('续租写入不重叠，数据库暂时失败后可续租，释放会清理定时器', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const renew = vi
      .fn()
      .mockImplementationOnce(() => held)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const dispose = maintainLease(renew);
    await vi.advanceTimersByTimeAsync(90000);
    expect(renew).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(60000);
    expect(renew).toHaveBeenCalledTimes(3);
    await dispose();
    await vi.advanceTimersByTimeAsync(90000);
    expect(renew).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
