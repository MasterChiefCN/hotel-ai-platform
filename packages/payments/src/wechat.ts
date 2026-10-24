import {
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
  X509Certificate,
} from 'node:crypto';
import { request } from 'node:https';
import type { WechatConfiguration } from '@prisma/client';
import { z } from 'zod';
import { decryptSecret } from '../../security/src';

export class WechatError extends Error {
  constructor(
    public readonly code: string,
    public readonly verified = false,
  ) {
    super(code);
  }
}
export const credentialsSchema = z
  .object({
    apiV3Key: z.string().regex(/^[\x21-\x7e]{32}$/),
    privateKey: z.string().trim().min(100).max(10000),
    verificationKey: z.string().trim().min(100).max(10000),
  })
  .strict();
export const configurationSchema = z
  .object({
    merchantId: z.string().regex(/^[0-9]{8,32}$/),
    appId: z.string().regex(/^wx[a-zA-Z0-9]{16}$/),
    merchantSerial: z
      .string()
      .regex(/^[A-Fa-f0-9]{16,64}$/)
      .transform((v) => v.toUpperCase()),
    verificationId: z
      .string()
      .regex(/^(PUB_KEY_ID_[a-zA-Z0-9]{10,80}|[A-Fa-f0-9]{16,64})$/)
      .transform((v) => (v.startsWith('PUB_KEY_ID_') ? v : v.toUpperCase())),
    notifyUrl: z
      .string()
      .max(450)
      .url()
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === 'https:' &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          (!u.port || u.port === '443') &&
          u.pathname.endsWith('/api/v1/payments/wechat/notify')
        );
      }, '回调地址须为公网 HTTPS 地址，以 /api/v1/payments/wechat/notify 结尾'),
  })
  .strict();
export function validateKeys(value: z.infer<typeof credentialsSchema>, verificationId: string) {
  try {
    const privateKey = createPrivateKey(value.privateKey);
    const publicKey = createPublicKey(value.verificationKey);
    if (
      privateKey.asymmetricKeyType !== 'rsa' ||
      privateKey.asymmetricKeyDetails?.modulusLength !== 2048 ||
      publicKey.asymmetricKeyType !== 'rsa' ||
      publicKey.asymmetricKeyDetails?.modulusLength !== 2048
    )
      throw new Error();
    if (value.verificationKey.includes('CERTIFICATE')) {
      const cert = new X509Certificate(value.verificationKey);
      if (
        verificationId.toUpperCase() !== cert.serialNumber.toUpperCase() ||
        new Date(cert.validTo) <= new Date() ||
        new Date(cert.validFrom) > new Date()
      )
        throw new Error();
    } else if (!verificationId.startsWith('PUB_KEY_ID_')) throw new Error();
    // 拒绝加密私钥、无效 PEM 及非 RSA2048 材料；不把 PEM 或解析异常回显。
    sign('RSA-SHA256', Buffer.from('configuration-validation'), privateKey);
  } catch {
    throw new WechatError('INVALID_KEY_MATERIAL');
  }
}
export interface WechatHttpResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: Buffer;
}
export interface WechatHttpRequest {
  method: 'GET' | 'POST';
  path: string;
  headers: Record<string, string>;
  body: string;
  maxBytes: number;
}
export class WechatTransport {
  // 只访问固定微信支付域名；不支持自定义地址，不跟随重定向。
  request = async (input: WechatHttpRequest): Promise<WechatHttpResponse> => {
    if (!input.path.startsWith('/v3/') || /[\r\n]/.test(input.path))
      throw new WechatError('INVALID_PATH');
    try {
      return await new Promise<WechatHttpResponse>((resolve, reject) => {
        const req = request(
          {
            hostname: 'api.mch.weixin.qq.com',
            port: 443,
            path: input.path,
            method: input.method,
            headers: input.headers,
            signal: AbortSignal.timeout(15000),
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > input.maxBytes) res.destroy(new WechatError('RESPONSE_TOO_LARGE'));
              else chunks.push(chunk);
            });
            res.on('error', reject);
            res.on('end', () => {
              const headers: Record<string, string | undefined> = {};
              for (const [k, v] of Object.entries(res.headers))
                headers[k] = typeof v === 'string' ? v : undefined;
              resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
            });
          },
        );
        req.on('error', reject);
        req.end(input.body);
      });
    } catch (error) {
      throw error instanceof WechatError ? error : new WechatError('NETWORK_ERROR');
    }
  };
}
export function verifyWechat(
  headers: Record<string, string | undefined>,
  body: Buffer,
  config: Pick<WechatConfiguration, 'verificationId'>,
  key: string,
  now = Date.now(),
) {
  const timestamp = headers['wechatpay-timestamp'];
  const nonce = headers['wechatpay-nonce'];
  const signature = headers['wechatpay-signature'];
  if (
    !timestamp ||
    !/^\d{10,12}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp) * 1000) > 300000 ||
    !nonce ||
    !/^[\x21-\x7e]{1,128}$/.test(nonce) ||
    headers['wechatpay-serial'] !== config.verificationId ||
    !signature ||
    !/^[A-Za-z0-9+/]{342}==$/.test(signature)
  )
    throw new WechatError('INVALID_SIGNATURE');
  try {
    if (key.includes('CERTIFICATE')) {
      const cert = new X509Certificate(key);
      if (new Date(cert.validTo).getTime() <= now || new Date(cert.validFrom).getTime() > now)
        throw new Error();
    }
    if (
      !verify(
        'RSA-SHA256',
        Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), body, Buffer.from('\n')]),
        key,
        Buffer.from(signature, 'base64'),
      )
    )
      throw new Error();
  } catch {
    throw new WechatError('INVALID_SIGNATURE');
  }
}
export class WechatClient {
  readonly credentials: z.infer<typeof credentialsSchema>;
  constructor(
    readonly configuration: WechatConfiguration,
    key: string,
    private readonly transport: WechatTransport,
  ) {
    this.credentials = credentialsSchema.parse(
      JSON.parse(
        decryptSecret(configuration.encryptedCredentials, key, `wechat:${configuration.id}`),
      ),
    );
  }
  private async call(method: 'GET' | 'POST', path: string, data?: object, download = false) {
    const body = data ? JSON.stringify(data) : '';
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(16).toString('hex');
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(`${method}\n${path}\n${timestamp}\n${nonce}\n${body}\n`),
      this.credentials.privateKey,
    ).toString('base64');
    const result = await this.transport.request({
      method,
      path,
      body,
      maxBytes: download ? 20 * 1024 * 1024 : 256 * 1024,
      headers: {
        Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${this.configuration.merchantId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.configuration.merchantSerial}"`,
        'Wechatpay-Serial': this.configuration.verificationId,
        'User-Agent': 'ZhisuAI/1.0',
        Accept: download ? 'application/octet-stream' : 'application/json',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body).toString(),
      },
    });
    let verified = false;
    // 成功 JSON/204 必须验签。错误报文若携带签名也必须验证；无签名错误仅可作为失败，不能证明付款/关单。
    if (
      !download &&
      ((result.status >= 200 && result.status < 300) || result.headers['wechatpay-signature'])
    ) {
      verifyWechat(
        result.headers,
        result.body,
        this.configuration,
        this.credentials.verificationKey,
      );
      verified = true;
    }
    if (result.status < 200 || result.status >= 300) {
      let code = `HTTP_${result.status}`;
      try {
        const parsed = z
          .object({ code: z.string().regex(/^[A-Z_]{1,70}$/) })
          .parse(JSON.parse(result.body.toString('utf8')));
        code = parsed.code;
      } catch {
        /* 不回显微信原始错误正文。 */
      }
      throw new WechatError(code, verified);
    }
    return result.body;
  }
  async json(method: 'GET' | 'POST', path: string, data?: object): Promise<unknown> {
    const body = await this.call(method, path, data);
    if (!body.length) return null;
    try {
      return JSON.parse(body.toString('utf8'));
    } catch {
      throw new WechatError('INVALID_RESPONSE');
    }
  }
  async download(url: string) {
    const parsed = new URL(url);
    if (
      parsed.origin !== 'https://api.mch.weixin.qq.com' ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      !/^\/v3\/(billdownload\/file|bill\/downloadurl)$/.test(parsed.pathname)
    )
      throw new WechatError('UNSAFE_BILL_URL');
    return this.call('GET', parsed.pathname + parsed.search, undefined, true);
  }
  notification(
    headers: Record<string, string | undefined>,
    raw: Buffer,
    previousApiV3Keys: string[] = [],
  ) {
    verifyWechat(headers, raw, this.configuration, this.credentials.verificationKey);
    try {
      const envelope = z
        .object({
          event_type: z.literal('TRANSACTION.SUCCESS'),
          resource_type: z.literal('encrypt-resource'),
          resource: z.object({
            algorithm: z.literal('AEAD_AES_256_GCM'),
            original_type: z.literal('transaction'),
            ciphertext: z.string().max(100000),
            nonce: z.string().length(12),
            associated_data: z.string().max(128).optional(),
          }),
        })
        .parse(JSON.parse(raw.toString('utf8')));
      const resource = envelope.resource;
      const ciphertext = Buffer.from(resource.ciphertext, 'base64');
      if (ciphertext.length < 17) throw new Error();
      for (const apiV3Key of new Set([this.credentials.apiV3Key, ...previousApiV3Keys])) {
        try {
          const cipher = createDecipheriv(
            'aes-256-gcm',
            Buffer.from(apiV3Key, 'utf8'),
            Buffer.from(resource.nonce),
          );
          cipher.setAAD(Buffer.from(resource.associated_data ?? ''));
          cipher.setAuthTag(ciphertext.subarray(-16));
          return JSON.parse(
            Buffer.concat([cipher.update(ciphertext.subarray(0, -16)), cipher.final()]).toString(
              'utf8',
            ),
          ) as unknown;
        } catch {
          /* 密钥轮换期间只尝试本商户已保存的历史密钥。 */
        }
      }
      throw new Error();
    } catch {
      throw new WechatError('INVALID_NOTIFICATION');
    }
  }
}
export const transactionSchema = z.object({
  mchid: z.string().min(1).max(32),
  appid: z.string().min(1).max(32),
  out_trade_no: z.string().min(6).max(32),
  trade_type: z.literal('NATIVE').optional(),
  trade_state: z.enum([
    'SUCCESS',
    'REFUND',
    'NOTPAY',
    'CLOSED',
    'REVOKED',
    'USERPAYING',
    'PAYERROR',
  ]),
  transaction_id: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  success_time: z.string().datetime({ offset: true }).optional(),
  amount: z
    .object({
      total: z.number().int().positive().max(2147483647).optional(),
      currency: z.literal('CNY').optional(),
      payer_total: z.number().int().nonnegative().optional(),
      payer_currency: z.literal('CNY').optional(),
    })
    .optional(),
});
export type WechatTransaction = z.infer<typeof transactionSchema>;
