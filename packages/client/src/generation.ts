import { api, ApiError, getCsrfToken } from './index';
import { SseParser } from '../../contracts/src/sse';
import {
  generationPhaseLabel,
  type GenerationPhase,
  type GenerationView,
} from '../../contracts/src/generation';
export async function streamGeneration(
  id: string,
  delta: (text: string) => void,
  progress: (phase: GenerationPhase) => void = () => {},
  reasoning: (text: string) => void = () => {},
): Promise<GenerationView> {
  const recover = () => api<GenerationView>(`/generations/${encodeURIComponent(id)}`);
  const csrf = await getCsrfToken();
  let response: Response;
  try {
    response = await fetch(`/api/v1/generations/${encodeURIComponent(id)}/stream`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: '{}',
    });
  } catch {
    return recover();
  }
  if (response.status >= 500 || (response.ok && !response.body)) return recover();
  if (!response.ok) throw new ApiError('无法读取结果，请查询原请求。', response.status);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let state: GenerationView | undefined;
  const parser = new SseParser((data) => {
    const event = JSON.parse(data) as {
      type: string;
      text?: string;
      request?: GenerationView;
      message?: string;
      phase?: GenerationPhase;
    };
    if (event.type === 'delta' && event.text) delta(event.text);
    if (event.type === 'reasoning' && event.text) reasoning(event.text);
    if (event.type === 'state') state = event.request;
    if (
      event.type === 'progress' &&
      event.phase &&
      Object.hasOwn(generationPhaseLabel, event.phase)
    )
      progress(event.phase);
    if (event.type === 'error') throw new Error(event.message);
  });
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      parser.push(decoder.decode(part.value, { stream: true }));
    }
    parser.push(decoder.decode());
  } catch {
    await reader.cancel().catch(() => {});
    return recover();
  } finally {
    reader.releaseLock();
  }
  return state ?? recover();
}
