import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { z } from 'zod';
import { isPublicAddress } from '../../../../../packages/providers/src/transport';

export interface WechatSubject {
  openid: string;
  unionid?: string;
}
const subject = z.object({
  openid: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  unionid: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,128}$/)
    .optional(),
  access_token: z.string().min(1).max(4096),
  scope: z
    .string()
    .max(1000)
    .refine((v) => v.split(',').includes('snsapi_login')),
});

// 固定官方主机、HTTPS、校验并固定 DNS；错误不包含 URL、Secret、code 或上游正文。
export class WechatLoginTransport {
  async exchange(appId: string, secret: string, code: string): Promise<WechatSubject> {
    const signal = AbortSignal.timeout(15000);
    try {
      const addresses = await Promise.race([
        lookup('api.weixin.qq.com', { all: true, verbatim: true }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error()), { once: true }),
        ),
      ]);
      if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
        throw new Error();
      const address = addresses[0]!;
      const query = new URLSearchParams({
        appid: appId,
        secret,
        code,
        grant_type: 'authorization_code',
      });
      const bytes = await new Promise<Buffer>((resolve, reject) => {
        const req = request(
          {
            protocol: 'https:',
            hostname: address.address,
            family: address.family,
            servername: 'api.weixin.qq.com',
            port: 443,
            agent: false,
            signal,
            path: `/sns/oauth2/access_token?${query}`,
            method: 'GET',
            headers: { Host: 'api.weixin.qq.com', Accept: 'application/json' },
          },
          (res) => {
            if (res.statusCode !== 200) {
              res.destroy();
              reject(new Error());
              return;
            }
            let size = 0;
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 16384) {
                res.destroy();
                reject(new Error());
              } else chunks.push(chunk);
            });
            res.on('error', reject);
            res.on('end', () => resolve(Buffer.concat(chunks)));
          },
        );
        req.on('error', reject);
        req.end();
      });
      const value = subject.parse(JSON.parse(bytes.toString('utf8')));
      // 登录只需要身份标识，不保留微信 access_token 或 refresh_token。
      return { openid: value.openid, ...(value.unionid ? { unionid: value.unionid } : {}) };
    } catch {
      throw new Error('WECHAT_EXCHANGE_FAILED');
    }
  }
}
