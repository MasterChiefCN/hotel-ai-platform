import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { encryptSecret } from '../../packages/security/src';
import { validateKeys, verifyWechat, WechatClient } from '../../packages/payments/src/wechat';
import {
  billDateWindow,
  parseTradeBill,
  yuanToMinor,
} from '../../packages/payments/src/reconciliation';
import { testWechat, tradeBill } from '../support/wechat';
const fixture = testWechat();
describe('微信 API v3 加密、签名和账单解析', () => {
  it('请求签名经独立商户公钥验证，应答原文验签拒绝篡改、未知序列号、重放和签名探测', async () => {
    const raw = Buffer.from('{"message":"酒店订阅"}');
    const headers = fixture.headers(raw);
    expect(() =>
      verifyWechat(headers, raw, fixture.fields, fixture.credentials.verificationKey),
    ).not.toThrow();
    for (const [h, b] of [
      [headers, Buffer.concat([raw, Buffer.from(' ')])],
      [{ ...headers, 'wechatpay-serial': 'other' }, raw],
      [{ ...headers, 'wechatpay-signature': 'WECHATPAY/SIGNTEST/probe' }, raw],
      [{ ...headers, 'wechatpay-timestamp': '1000000000' }, raw],
    ] as const)
      expect(() => verifyWechat(h, b, fixture.fields, fixture.credentials.verificationKey)).toThrow(
        'INVALID_SIGNATURE',
      );
  });
  it('回调先验证原文 RSA 签名再用 API v3 密钥解密 AES-GCM；AAD 或密钥不匹配拒绝', () => {
    const id = randomUUID();
    const config = {
      id,
      ...fixture.fields,
      encryptedCredentials: encryptSecret(
        JSON.stringify(fixture.credentials),
        '1'.repeat(64),
        `wechat:${id}`,
      ),
      keyVersion: 1,
      createdAt: new Date(),
    };
    const client = new WechatClient(config, '1'.repeat(64), fixture.transport);
    const notification = fixture.notification({ trade_state: 'SUCCESS', amount: { total: 1500 } });
    expect(client.notification(notification.headers, Buffer.from(notification.body))).toMatchObject(
      { trade_state: 'SUCCESS' },
    );
    const changed = notification.body.replace('transaction"', 'other"');
    expect(() =>
      client.notification(fixture.headers(Buffer.from(changed)), Buffer.from(changed)),
    ).toThrow('INVALID_NOTIFICATION');
    const wrong = new WechatClient(
      {
        ...config,
        encryptedCredentials: encryptSecret(
          JSON.stringify({ ...fixture.credentials, apiV3Key: 'x'.repeat(32) }),
          '1'.repeat(64),
          `wechat:${id}`,
        ),
      },
      '1'.repeat(64),
      fixture.transport,
    );
    expect(() => wrong.notification(notification.headers, Buffer.from(notification.body))).toThrow(
      'INVALID_NOTIFICATION',
    );
    expect(() => validateKeys(fixture.credentials, fixture.fields.verificationId)).not.toThrow();
    expect(() =>
      validateKeys(
        { ...fixture.credentials, privateKey: fixture.credentials.verificationKey },
        fixture.fields.verificationId,
      ),
    ).toThrow('INVALID_KEY_MATERIAL');
  });
  it('账单人民币金额以整数分转换，保留大整数，拒绝浮点、格式不符和截断账单', () => {
    expect(yuanToMinor('9007199254740.99')).toBe(900719925474099n);
    for (const v of ['1e3', '-1', '1.001', 'NaN']) expect(() => yuanToMinor(v)).toThrow();
    const bill = tradeBill([
      { outTradeNo: 'a'.repeat(32), transactionId: 'wx1234', amount: '15.01' },
    ]);
    expect(parseTradeBill(Buffer.from('\uFEFF' + bill))![0]).toMatchObject({
      amountMinor: '1501',
      refundMinor: '0',
    });
    expect(() => parseTradeBill(Buffer.from(bill.split('总交易单数')[0]!))).toThrow(
      'INCOMPLETE_BILL',
    );
    expect(() => parseTradeBill(Buffer.from(bill.replace('订单金额', '应结订单金额')))).toThrow(
      'UNSUPPORTED_BILL_FORMAT',
    );
  });
  it('对账日期使用北京时间，拒绝今天、未来、无效日历和 90 天外日期', () => {
    const now = new Date('2026-10-24T02:00:00Z');
    expect(billDateWindow('2026-10-23', now).startsAt.toISOString()).toBe(
      '2026-10-22T16:00:00.000Z',
    );
    for (const d of ['2026-10-24', '2026-10-25', '2026-02-30', '2026-01-01'])
      expect(() => billDateWindow(d, now)).toThrow('INVALID_BILL_DATE');
  });
  it('账单下载仅允许微信固定域名和账单路径，不向任意链接发送商户签名', async () => {
    const id = randomUUID();
    const client = new WechatClient(
      {
        id,
        ...fixture.fields,
        encryptedCredentials: encryptSecret(
          JSON.stringify(fixture.credentials),
          '1'.repeat(64),
          `wechat:${id}`,
        ),
        keyVersion: 1,
        createdAt: new Date(),
      },
      '1'.repeat(64),
      fixture.transport,
    );
    for (const url of [
      'http://api.mch.weixin.qq.com/v3/billdownload/file',
      'https://evil.example/v3/billdownload/file',
      'https://api.mch.weixin.qq.com.evil.example/v3/billdownload/file',
      'https://api.mch.weixin.qq.com/v3/certificates',
      'https://u:p@api.mch.weixin.qq.com/v3/billdownload/file',
    ])
      await expect(client.download(url)).rejects.toThrow('UNSAFE_BILL_URL');
  });
});
