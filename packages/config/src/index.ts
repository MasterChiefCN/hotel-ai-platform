import { z } from 'zod';

const originSchema = z
  .url()
  .refine((v) => /^https?:\/\//.test(v), '必须使用 HTTP(S) 来源')
  .refine((v) => {
    try {
      const url = new URL(v);
      return (
        !url.username &&
        !url.password &&
        !url.hostname.includes('*') &&
        url.pathname === '/' &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  }, '只填写协议、域名或 IP 和端口，不含路径、账号或查询参数')
  .transform((v) => new URL(v).origin);
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_DOCS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGIN: originSchema.default('http://localhost:3000'),
  ADMIN_ORIGIN: originSchema.default('http://localhost:3001'),
  DATABASE_URL: z.url().refine((v) => /^postgres(ql)?:/.test(v), '必须使用 PostgreSQL'),
  REDIS_URL: z.url().refine((v) => /^rediss?:/.test(v), '必须使用 Redis'),
  CHANNEL_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).default('.dev-data/storage'),
});

export type Environment = z.infer<typeof schema>;
export function loadEnvironment(input: Record<string, unknown> = process.env): Environment {
  const result = schema.safeParse(input);
  if (!result.success) {
    // 只记录字段名，避免将密钥或数据库连接串写入日志。
    throw new Error(
      `环境变量校验失败：${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
    );
  }
  return result.data;
}
