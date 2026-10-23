import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{2,31}$/, '用户名须为 3–32 位，以英文字母开头，仅含字母、数字和下划线');
export const passwordSchema = z.string().min(12, '密码至少 12 位').max(128, '密码最多 128 位');
export const uuidSchema = z.uuid();
export const userSelect = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  status: true,
  platformRole: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const;

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；'),
    );
  return result.data;
}
export const uuid = (value: string) => parse(uuidSchema, value);
