import { createServer } from 'node:http';
import { SseParser } from '../../packages/contracts/src/sse';
import { operationFixture } from './operations';
import { otaFixture } from './ota';
import { RequestDeadline } from '../../packages/providers/src/deadline';
export const fixturePng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC';
import {
  OpenAiTransport,
  type UpstreamRequest,
  UpstreamError,
  encodeUpstreamBody,
} from '../../packages/providers/src/transport';

// 仅测试注入：真实 HTTP 上游，生产无绕过私网/HTTPS 检查的开关。
export async function testUpstream() {
  const state = {
    models: ['auto', 'gpt-image-2'],
    status: 200,
    invalid: false,
    missingUsage: false,
    operationResponse: null as string | null,
    otaResponse: null as string | null,
    operationStreamHold: null as Promise<void> | null,
    reasoningChunks: [] as { field: 'reasoning_content' | 'reasoning'; text: string }[],
    reasoningStreamHold: null as Promise<void> | null,
    finishReason: 'stop' as 'stop' | 'length',
    agentResponses: [] as {
      content?: string;
      reasoningContent?: string;
      reasoning?: string;
      tools?: { name: string; arguments: object }[];
    }[],
    invalidUsage: false,
    excessiveUsage: false,
    outputTokens: 4,
    truncatedStream: false,
    key: 'fixture-channel-key',
    calls: [] as {
      endpoint: string;
      body?: Record<string, unknown>;
      files?: { bytes: Buffer; contentType: string; name: string }[];
    }[],
    hold: null as null | Promise<void>,
  };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks);
    let body: Record<string, unknown> | undefined;
    let files: { bytes: Buffer; contentType: string; name: string }[] | undefined;
    if (req.headers['content-type']?.startsWith('multipart/')) {
      const form = await new Response(raw, {
        headers: { 'Content-Type': req.headers['content-type'] },
      }).formData();
      body = {};
      files = [];
      for (const [name, value] of form.entries()) {
        if (typeof value === 'string') body[name] = value;
        else
          files.push({
            bytes: Buffer.from(await value.arrayBuffer()),
            contentType: value.type,
            name: value.name,
          });
      }
    } else
      body = raw.length ? (JSON.parse(raw.toString('utf8')) as Record<string, unknown>) : undefined;
    const endpoint = req.url!.replace('/v1/', '');
    state.calls.push({ endpoint, body, ...(files ? { files } : {}) });
    if (state.hold) await state.hold;
    res.setHeader('Content-Type', body?.stream ? 'text/event-stream' : 'application/json');
    res.statusCode = req.headers.authorization === `Bearer ${state.key}` ? state.status : 401;
    if (res.statusCode !== 200) {
      res.end(JSON.stringify({ error: `never-expose ${state.key}` }));
      return;
    }
    if (state.invalid) {
      res.end(JSON.stringify({ error: `never-expose ${state.key}` }));
      return;
    }
    if (endpoint === 'models')
      res.end(JSON.stringify({ data: state.models.map((id) => ({ id })) }));
    else if (endpoint === 'chat/completions' && body?.stream) {
      res.flushHeaders();
      for (const chunk of state.reasoningChunks)
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { [chunk.field]: chunk.text }, finish_reason: null }] })}\n\n`,
        );
      if (state.reasoningStreamHold) await state.reasoningStreamHold;
      if (Array.isArray(body.tools)) {
        const reply = state.agentResponses.shift() ?? {
          content: '已完成当前任务，可查看右侧成果或继续补充要求。',
        };
        const calls = reply.tools?.map((t, i) => ({
          index: i,
          id: 'call_' + state.calls.length + '_' + i,
          type: 'function',
          function: { name: t.name, arguments: JSON.stringify(t.arguments) },
        }));
        if (reply.reasoningContent !== undefined || reply.reasoning !== undefined)
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: reply.reasoningContent, reasoning: reply.reasoning }, finish_reason: null }] })}\n\n`,
          );
        if (calls?.length) {
          for (const c of calls) {
            const n = Math.floor(c.function.arguments.length / 2);
            res.write(
              `data: ${JSON.stringify({ id: 'agent_fixture', choices: [{ index: 0, delta: { tool_calls: [{ ...c, function: { name: c.function.name, arguments: c.function.arguments.slice(0, n) } }] }, finish_reason: null }] })}\n\n`,
            );
            res.write(
              `data: ${JSON.stringify({ id: 'agent_fixture', choices: [{ index: 0, delta: { tool_calls: [{ index: c.index, function: { arguments: c.function.arguments.slice(n) } }] }, finish_reason: null }] })}\n\n`,
            );
          }
        }
        res.write(
          `data: ${JSON.stringify({ id: 'agent_fixture', choices: [{ index: 0, delta: { content: reply.content ?? '' }, finish_reason: calls?.length ? 'tool_calls' : 'stop' }] })}\n\n`,
        );
        if (!state.missingUsage)
          res.write(
            `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 2 } } })}\n\n`,
          );
        res.end(state.truncatedStream ? '' : 'data: [DONE]\n\n');
        return;
      }
      const prompt = JSON.stringify(body.messages);
      const ota = prompt.includes('智宿AI酒店OTA运营助手');
      const operation = prompt.includes('智宿AI运营结果') || ota;
      const firstContent = (
        body.messages as { content: string | { type: string; text?: string }[] }[]
      )[0]!.content;
      const textPrompt =
        typeof firstContent === 'string'
          ? firstContent
          : (firstContent.find((c) => c.type === 'text')?.text ?? '');
      const resultText = operation
        ? ota
          ? (state.otaResponse ?? JSON.stringify(otaFixture(textPrompt)))
          : (state.operationResponse ??
            JSON.stringify(
              operationFixture(
                prompt.includes('本次只根据基准脚本生成分镜'),
                prompt.includes('场景：marketing'),
              ),
            ))
        : '酒店营销方案';
      const mid = operation ? Math.floor(resultText.length / 2) : 2;
      res.write(
        `data: ${JSON.stringify({ id: 'chat_fixture', choices: [{ index: 0, delta: { content: resultText.slice(0, mid) }, finish_reason: null }] })}\n\n`,
      );
      if (operation) await state.operationStreamHold;
      await new Promise<void>((resolve) => setImmediate(resolve));
      res.write(
        `data: ${JSON.stringify({ id: 'chat_fixture', choices: [{ index: 0, delta: { content: resultText.slice(mid) }, finish_reason: state.finishReason }] })}\n\n`,
      );
      if (!state.missingUsage)
        res.write(
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: state.excessiveUsage ? 1000000 : state.outputTokens, prompt_tokens_details: { cached_tokens: state.invalidUsage ? 11 : 2 } } })}\n\n`,
        );
      res.end(state.truncatedStream ? '' : 'data: [DONE]\n\n');
    } else if (endpoint === 'chat/completions')
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
    else if (endpoint === 'images/generations' || endpoint === 'images/edits')
      res.end(JSON.stringify({ data: [{ b64_json: fixturePng }] }));
    else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test upstream unavailable');
  const transport: OpenAiTransport = {
    async stream(input, consume) {
      const deadline = new RequestDeadline(input.timeoutMs, input.streamTimeouts, input.signal);
      try {
        const response = await fetch(`http://127.0.0.1:${address.port}/v1/${input.endpoint}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${input.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(input.body),
          signal: deadline.signal,
        });
        deadline.connected();
        if (!response.ok) throw new UpstreamError(`HTTP_${response.status}`);
        const parser = new SseParser((data) => {
          if (consume(data) === true) deadline.progress();
        });
        const decoder = new TextDecoder();
        for await (const chunk of response.body!) {
          deadline.received();
          parser.push(decoder.decode(chunk, { stream: true }));
        }
        parser.push(decoder.decode());
      } catch (error) {
        if (deadline.signal.aborted) throw new UpstreamError(deadline.code);
        throw error;
      } finally {
        deadline.dispose();
      }
    },
    async json(input: UpstreamRequest) {
      const encoded = input.body ? encodeUpstreamBody(input) : undefined;
      const response = await fetch(`http://127.0.0.1:${address.port}/v1/${input.endpoint}`, {
        method: input.body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${input.apiKey}`,
          'Content-Type': encoded?.contentType ?? 'application/json',
        },
        body: encoded?.payload,
        signal: AbortSignal.timeout(input.timeoutMs),
      });
      if (!response.ok) throw new UpstreamError(`HTTP_${response.status}`);
      return response.json();
    },
  };
  return {
    state,
    transport,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
