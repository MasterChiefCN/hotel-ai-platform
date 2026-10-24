import { randomToken } from '../../packages/security/src';
import type { WechatSubject } from '../../apps/api/src/modules/identity/wechat.transport';
export function testWechatLogin() {
  const codes = new Map<string, WechatSubject>();
  const state = { calls: 0, hold: undefined as Promise<void> | undefined, fail: false };
  const fields = { appId: 'wx1234567890abcdef', appSecret: '0123456789abcdef0123456789abcdef' };
  return {
    fields,
    state,
    issue(openid: string, unionid?: string) {
      const code = randomToken();
      codes.set(code, { openid, ...(unionid ? { unionid } : {}) });
      return code;
    },
    transport: {
      async exchange(appId: string, secret: string, code: string) {
        state.calls++;
        const subject = codes.get(code);
        codes.delete(code);
        if (state.hold) await state.hold;
        if (state.fail || appId !== fields.appId || secret !== fields.appSecret || !subject)
          throw new Error('WECHAT_EXCHANGE_FAILED');
        return subject;
      },
    },
  };
}
