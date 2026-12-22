import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { isValidNewPassword, newPasswordHint } from '../../../../packages/contracts/src/identity';

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{2,31}$/, '用户名须为 3–32 位，以英文字母开头，仅含字母、数字和下划线');
export const passwordSchema = z.string().refine(isValidNewPassword, newPasswordHint);
export const uuidSchema = z.uuid();
export const userSelect = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  status: true,
  platformRole: true,
  emailVerifiedAt: true,
  phone: true,
  phoneVerifiedAt: true,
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

export function commaEnumFilter<const T extends string>(
  allowed: readonly T[],
  errorMessage: string,
) {
  const valid = new Set<string>(allowed);
  return z
    .string()
    .transform((value, ctx) => {
      const parts = value.split(',').map((part) => part.trim());
      if (parts.length === 0 || parts.some((part) => !valid.has(part))) {
        ctx.addIssue({ code: 'custom', message: errorMessage });
        return z.NEVER;
      }
      return [...new Set(parts)] as T[];
    })
    .optional();
}
