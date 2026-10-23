import { z } from 'zod';

const optionalSecret = z.string().trim().optional().default('');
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
const schema = z
  .object({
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
    STORAGE_DRIVER: z.enum(['memory', 'cos']).default('memory'),
    COS_SECRET_ID: optionalSecret,
    COS_SECRET_KEY: optionalSecret,
    COS_SECURITY_TOKEN: optionalSecret,
    COS_BUCKET: optionalSecret,
    COS_REGION: z.string().default('ap-guangzhou'),
    COS_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
      .default('hotel-ai'),
    COS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_DRIVER === 'cos') {
      for (const key of ['COS_SECRET_ID', 'COS_SECRET_KEY', 'COS_BUCKET', 'COS_REGION'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'COS 模式必填' });
      }
      if (!/^.+-\d+$/.test(env.COS_BUCKET))
        ctx.addIssue({
          code: 'custom',
          path: ['COS_BUCKET'],
          message: '存储桶名称须包含 APPID 后缀',
        });
    }
    if (env.NODE_ENV === 'production' && env.STORAGE_DRIVER === 'memory') {
      ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: '生产环境必须使用 COS' });
    }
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
