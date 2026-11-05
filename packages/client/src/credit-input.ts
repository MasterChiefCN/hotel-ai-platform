import { creditAmountSchema, positiveCreditsSchema } from '../../contracts/src/credit-schemas';

// Reuse server validation so extra decimals are rejected rather than silently rounded by a widget.
export const creditInputRule = (positive = false) => ({
  async validator(_rule: unknown, value: unknown) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('请输入积分，最多两位小数');
    const result = (positive ? positiveCreditsSchema : creditAmountSchema).safeParse(value);
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? '积分无效');
  },
});
