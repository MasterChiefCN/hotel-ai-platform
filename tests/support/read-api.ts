import type { APIRequestContext } from '@playwright/test';

type ReadOptions = Omit<NonNullable<Parameters<APIRequestContext['get']>[1]>, 'maxRetries'>;

// Only read-only test probes may retry a reset connection. HTTP errors still reach the assertions.
export function readApi(request: APIRequestContext, url: string, options?: ReadOptions) {
  return request.get(url, { ...options, maxRetries: 2 });
}
