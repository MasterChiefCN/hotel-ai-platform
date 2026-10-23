// 仅包含浏览器 HTTP 调用，不读取任何服务端环境变量。
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    const response = await fetch('/api/v1/auth/csrf', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) throw new ApiError('暂时无法连接账号服务', response.status);
    const csrf = (await response.json()) as { csrfToken: string };
    headers['x-csrf-token'] = csrf.csrfToken;
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined,
  });
  const result = (await response.json().catch(() => ({ message: '服务暂不可用' }))) as T & {
    message?: string | string[];
  };
  if (!response.ok)
    throw new ApiError(
      typeof result === 'string'
        ? result
        : Array.isArray(result.message)
          ? result.message.join('；')
          : (result.message ?? '请求失败'),
      response.status,
    );
  return result;
}
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试';
