// 两个前端也可复用；只接受 HTTPS 根域名，不接受路径、端口、凭据或查询参数。
export function normalizeStorageDomain(value: string): string {
  const input = value.trim();
  if (
    !/^(?:https:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?\/?$/i.test(
      input,
    )
  )
    throw new Error('填写 HTTPS 域名，不含路径、端口或参数');
  const url = new URL(input.includes('://') ? input : `https://${input}`);
  if (
    url.hostname.length > 253 ||
    /(^|\.)(localhost|local|internal|lan|home|test|invalid)$/i.test(url.hostname)
  )
    throw new Error('请填写有效的公网域名');
  return url.origin;
}

export function defaultCosEndpoint(bucket: string, region: string): string {
  return `https://${bucket}.cos.${region}.myqcloud.com`;
}

export function isCosEndpoint(endpoint: string, bucket: string, region: string): boolean {
  return (
    endpoint === defaultCosEndpoint(bucket, region) ||
    endpoint === `https://${bucket}.cos.${region}.tencentcos.cn`
  );
}
