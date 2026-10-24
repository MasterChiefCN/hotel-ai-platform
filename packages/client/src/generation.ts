import { api, ApiError } from './index';
import { SseParser } from '../../contracts/src/sse';
import type { GenerationView } from '../../contracts/src/generation';
export async function streamGeneration(
  id: string,
  delta: (text: string) => void,
): Promise<GenerationView> {
  const csrf = await api<{ csrfToken: string }>('/auth/csrf');
  const response = await fetch(`/api/v1/generations/${encodeURIComponent(id)}/stream`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf.csrfToken },
    body: '{}',
  });
  if (!response.ok || !response.body)
    throw new ApiError('无法读取结果，请查询原请求。', response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let state: GenerationView | undefined;
  const parser = new SseParser((data) => {
    const event = JSON.parse(data) as {
      type: string;
      text?: string;
      request?: GenerationView;
      message?: string;
    };
    if (event.type === 'delta' && event.text) delta(event.text);
    if (event.type === 'state') state = event.request;
    if (event.type === 'error') throw new Error(event.message);
  });
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      parser.push(decoder.decode(part.value, { stream: true }));
    }
    parser.push(decoder.decode());
  } finally {
    reader.releaseLock();
  }
  if (!state) throw new Error('连接中断，请查询原请求；原请求仍会继续处理。');
  return state;
}
