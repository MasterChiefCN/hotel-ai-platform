const key = 'hotel-ai:subscription-intent';
// 浏览器只记套餐 ID；价格、积分、周期和可购买状态均须重新查询服务端。
export function rememberPlan(planId: string) {
  sessionStorage.setItem(key, JSON.stringify({ planId, at: Date.now() }));
}
export function hasPendingPlan(): boolean {
  if (typeof window === 'undefined') return false;
  const value = sessionStorage.getItem(key);
  if (!value) return false;
  try {
    const data = JSON.parse(value) as { planId?: unknown; at?: unknown };
    return (
      typeof data.planId === 'string' &&
      typeof data.at === 'number' &&
      Date.now() - data.at < 3600000
    );
  } catch {
    return false;
  }
}
export function takePlan(): string | undefined {
  const value = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if (!value) return;
  try {
    const data = JSON.parse(value) as { planId?: unknown; at?: unknown };
    if (
      typeof data.planId === 'string' &&
      typeof data.at === 'number' &&
      Date.now() - data.at < 3600000
    )
      return data.planId;
  } catch {
    /* 丢弃过期或损坏的意向。 */
  }
}
