import {
  createCipheriv,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import type {
  WechatHttpRequest,
  WechatTransport,
  WechatTransaction,
} from '../../packages/payments/src/wechat';
export function testWechat() {
  const merchant = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const platform = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const fields = {
    merchantId: '1900000001',
    appId: 'wx1234567890abcdef',
    merchantSerial: 'ABCDEF1234567890ABCDEF1234567890',
    verificationId: 'PUB_KEY_ID_0000000000000024101100397200000006',
    notifyUrl: 'https://pay.example.com/api/v1/payments/wechat/notify',
  };
  const credentials = {
    apiV3Key: '0123456789abcdef0123456789abcdef',
    privateKey: merchant.privateKey,
    verificationKey: platform.publicKey,
  };
  const state = {
    created: 0,
    closed: 0,
    queried: 0,
    tamper: false,
    unknownSerial: false,
    oldTimestamp: false,
    unsignedErrors: false,
    networkError: false,
    hashMismatch: false,
    noBill: false,
    bill: '',
    downloadUrl: 'https://api.mch.weixin.qq.com/v3/billdownload/file?token=fixture',
    nativeHook: undefined as (() => Promise<void>) | undefined,
    queryHook: undefined as (() => Promise<void>) | undefined,
  };
  const orders = new Map<string, WechatTransaction>();
  const refunds = new Map<string, unknown>();
  function headers(body: Buffer) {
    const timestamp = Math.floor(Date.now() / 1000 - (state.oldTimestamp ? 600 : 0)).toString();
    const nonce = randomBytes(16).toString('hex');
    return {
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': nonce,
      'wechatpay-serial': state.unknownSerial ? 'PUB_KEY_ID_UNKNOWN_KEY' : fields.verificationId,
      'wechatpay-signature': sign(
        'RSA-SHA256',
        Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), body, Buffer.from('\n')]),
        platform.privateKey,
      ).toString('base64'),
    };
  }
  function response(status: number, data: unknown) {
    const body = data === null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(data));
    const h = state.unsignedErrors && status >= 400 ? {} : headers(body);
    return {
      status,
      headers: h,
      body: state.tamper ? Buffer.concat([body, Buffer.from(' ')]) : body,
    };
  }
  const transport: WechatTransport = {
    request: async (input: WechatHttpRequest) => {
      const auth = Object.fromEntries(
        [...input.headers.Authorization!.matchAll(/([a-z_]+)="([^"]+)"/g)].map((m) => [
          m[1]!,
          m[2]!,
        ]),
      );
      if (
        auth.mchid !== fields.merchantId ||
        auth.serial_no !== fields.merchantSerial ||
        !verify(
          'RSA-SHA256',
          Buffer.from(
            `${input.method}\n${input.path}\n${auth.timestamp}\n${auth.nonce_str}\n${input.body}\n`,
          ),
          merchant.publicKey,
          Buffer.from(auth.signature!, 'base64'),
        )
      )
        return response(401, { code: 'SIGN_ERROR' });
      if (state.networkError) throw new Error('simulated network outage');
      if (input.path.startsWith('/v3/refund/domestic/refunds/')) {
        const refund = refunds.get(decodeURIComponent(input.path.split('/').at(-1)!));
        return refund ? response(200, refund) : response(404, { code: 'RESOURCE_NOT_EXISTS' });
      }
      if (
        input.path.startsWith('/v3/billdownload/') ||
        input.path.startsWith('/v3/bill/downloadurl')
      )
        return { status: 200, headers: {}, body: Buffer.from(state.bill) };
      if (input.path.startsWith('/v3/bill/tradebill')) {
        if (state.noBill) return response(400, { code: 'NO_STATEMENT_EXIST' });
        return response(200, {
          hash_type: 'SHA1',
          hash_value: state.hashMismatch
            ? '0'.repeat(40)
            : createHash('sha1').update(state.bill).digest('hex'),
          download_url: state.downloadUrl,
        });
      }
      if (input.path === '/v3/pay/transactions/native') {
        state.created++;
        await state.nativeHook?.();
        const body = JSON.parse(input.body) as {
          out_trade_no: string;
          appid: string;
          mchid: string;
          amount: { total: number; currency: 'CNY' };
        };
        if (!orders.has(body.out_trade_no))
          orders.set(body.out_trade_no, {
            appid: body.appid,
            mchid: body.mchid,
            out_trade_no: body.out_trade_no,
            trade_type: 'NATIVE',
            trade_state: 'NOTPAY',
            amount: body.amount,
          });
        return response(200, { code_url: `weixin://wxpay/bizpayurl?pr=${body.out_trade_no}` });
      }
      const no = input.path.split('/')[5]?.split('?')[0] ?? '';
      const order = orders.get(no);
      if (input.path.endsWith('/close')) {
        if (!order) return response(404, { code: 'ORDER_NOT_EXIST' });
        if (order.trade_state === 'SUCCESS') return response(400, { code: 'ORDER_PAID' });
        state.closed++;
        order.trade_state = 'CLOSED';
        return response(204, null);
      }
      state.queried++;
      await state.queryHook?.();
      return order ? response(200, order) : response(404, { code: 'ORDER_NOT_EXIST' });
    },
  };
  function paid(no: string, changes: Partial<WechatTransaction> = {}) {
    const previous = orders.get(no);
    if (!previous) throw new Error('Missing mock order');
    const value = {
      ...previous,
      trade_state: 'SUCCESS' as const,
      transaction_id: `WX${no}`,
      success_time: new Date().toISOString(),
      ...changes,
    };
    orders.set(no, value);
    return value;
  }
  function notification(value: unknown) {
    const nonce = randomBytes(6).toString('hex');
    const aad = 'transaction';
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(credentials.apiV3Key),
      Buffer.from(nonce),
    );
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString('base64');
    const body = Buffer.from(
      JSON.stringify({
        id: randomBytes(16).toString('hex'),
        event_type: 'TRANSACTION.SUCCESS',
        resource_type: 'encrypt-resource',
        resource: {
          algorithm: 'AEAD_AES_256_GCM',
          original_type: 'transaction',
          nonce,
          associated_data: aad,
          ciphertext,
        },
      }),
    );
    return { body: body.toString(), headers: headers(body) };
  }
  return { fields, credentials, state, orders, refunds, transport, paid, notification, headers };
}
export function tradeBill(
  rows: {
    outTradeNo: string;
    transactionId: string;
    amount: string;
    state?: string;
    merchantId?: string;
    appId?: string;
    refund?: string;
    time?: string;
  }[],
) {
  const header =
    '交易时间,公众账号ID,商户号,微信订单号,商户订单号,交易类型,交易状态,货币种类,订单金额,退款金额';
  const body = rows
    .map((r) =>
      [
        r.time ?? '2026-10-23 12:00:00',
        r.appId ?? 'wx1234567890abcdef',
        r.merchantId ?? '1900000001',
        r.transactionId,
        r.outTradeNo,
        'NATIVE',
        r.state ?? 'SUCCESS',
        'CNY',
        r.amount,
        r.refund ?? '0.00',
      ]
        .map((c) => '`' + c)
        .join(','),
    )
    .join('\n');
  return `${header}\n${body}\n总交易单数,订单总金额\n\`${rows.length},\`0.00\n`;
}
