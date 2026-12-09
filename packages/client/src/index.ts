// 仅包含浏览器 HTTP 调用，不读取任何服务端环境变量。
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly missingFields?: string[],
  ) {
    super(message);
  }
}
let pendingCsrf: Promise<string> | undefined;

// 只合并正在获取的凭证，不跨请求轮次缓存；登录/登出后仍从当前 Cookie 获取。
export async function getCsrfToken(): Promise<string> {
  if (!pendingCsrf)
    pendingCsrf = (async () => {
      const response = await fetch('/api/v1/auth/csrf', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new ApiError('暂时无法连接账号服务', response.status);
      const csrf = (await response.json()) as { csrfToken?: unknown };
      if (typeof csrf.csrfToken !== 'string' || !csrf.csrfToken)
        throw new ApiError('暂时无法连接账号服务', 503);
      return csrf.csrfToken;
    })();
  const request = pendingCsrf;
  try {
    return await request;
  } finally {
    if (pendingCsrf === request) pendingCsrf = undefined;
  }
}

export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  options?: { onSend?: () => void; timeoutMs?: number },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    headers['x-csrf-token'] = await getCsrfToken();
    headers['Content-Type'] = 'application/json';
  }
  options?.onSend?.();
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(options?.timeoutMs && { signal: AbortSignal.timeout(options.timeoutMs) }),
    body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined,
  });
  const result = (await response.json().catch(() => ({ message: '服务暂不可用' }))) as T & {
    message?: string | string[];
    code?: string;
    missingFields?: string[];
  };
  if (!response.ok)
    throw new ApiError(
      typeof result === 'string'
        ? result
        : Array.isArray(result.message)
          ? result.message.join('；')
          : (result.message ?? '请求失败'),
      response.status,
      result.code,
      result.missingFields,
    );
  return result;
}
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试';
