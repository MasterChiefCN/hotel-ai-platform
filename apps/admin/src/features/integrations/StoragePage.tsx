import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, InputNumber, Space, Spin, Switch } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import type { StorageView } from '../../../../../packages/contracts/src/storage';
import { PageShell } from '../../design-system/components/PageShell';
import { SetupStepper, type SetupStepItem } from '../../design-system/components/SetupStepper';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';

export function StoragePage() {
  const [settings, setSettings] = useState<StorageView>();
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('ap-guangzhou');
  const [endpoint, setEndpoint] = useState('');
  const [cdnDomain, setCdnDomain] = useState('');
  const [prefix, setPrefix] = useState('hotel-ai');
  const [signedUrlTtlSeconds, setSignedUrlTtlSeconds] = useState(300);
  const [secretId, setSecretId] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [securityToken, setSecurityToken] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function applySettings(next: StorageView) {
    setSettings(next);
    setBucket(next.bucket);
    setRegion(next.region || 'ap-guangzhou');
    setEndpoint(next.endpoint);
    setCdnDomain(next.cdnDomain ?? '');
    setPrefix(next.prefix || 'hotel-ai');
    setSignedUrlTtlSeconds(next.signedUrlTtlSeconds || 300);
  }

  useEffect(() => {
    setLoading(true);
    api<StorageView>('/admin/storage')
      .then((res) => {
        applySettings(res);
        setError('');
      })
      .catch((e) => setError(messageOf(e)))
      .finally(() => setLoading(false));
  }, []);

  async function saveConfig() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const endpointText = endpoint.trim();
      if (!endpointText) {
        throw new Error('请填写 Endpoint 域名');
      }
      const cdnText = cdnDomain.trim();
      let normalizedCdn: string | null = null;
      if (cdnText) {
        let parsed: URL;
        try {
          parsed = new URL(cdnText);
        } catch {
          throw new Error('填写 HTTPS 域名，不含路径、端口或参数');
        }
        if (
          parsed.protocol !== 'https:' ||
          parsed.username ||
          parsed.password ||
          parsed.search ||
          parsed.hash ||
          (parsed.port && parsed.port !== '443') ||
          (parsed.pathname !== '' && parsed.pathname !== '/')
        ) {
          throw new Error('填写 HTTPS 域名，不含路径、端口或参数');
        }
        normalizedCdn = parsed.origin;
      }
      const hasPartialCred = Boolean(secretId.trim() || secretKey.trim() || securityToken.trim());
      if ((hasPartialCred || !settings.hasCredentials) && (!secretId.trim() || !secretKey.trim())) {
        throw new Error('请填写完整的 COS SecretId 和 SecretKey');
      }
      const next = await api<StorageView>('/admin/storage', 'POST', {
        revision: settings.revision,
        enabled: false,
        configuration: {
          bucket: bucket.trim(),
          region: region.trim(),
          endpoint: endpointText,
          cdnDomain: normalizedCdn,
          prefix: prefix.trim(),
          signedUrlTtlSeconds,
        },
        ...(secretId.trim() && secretKey.trim()
          ? {
              credentials: {
                secretId: secretId.trim(),
                secretKey: secretKey.trim(),
                ...(securityToken.trim() ? { securityToken: securityToken.trim() } : {}),
              },
            }
          : {}),
      });
      applySettings(next);
      setSecretId('');
      setSecretKey('');
      setSecurityToken('');
      toast.success('COS 配置已保存，请测试连接后启用。');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<StorageView & { message?: string }>('/admin/storage/test', 'POST', {
        revision: settings.revision,
      });
      applySettings(res);
      toast.success('连接测试通过，可以开启腾讯云 COS。');
    } catch (e) {
      setError(messageOf(e));
      if (e instanceof ApiError && e.status === 400) {
        try {
          setSettings(await api<StorageView>('/admin/storage'));
        } catch {
          /* Keep current error displayed for retry. */
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(enabled: boolean) {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<StorageView>('/admin/storage', 'POST', {
        revision: settings.revision,
        enabled,
      });
      applySettings(res);
      toast.success(
        res.enabled
          ? '已启用腾讯云 COS，后续新文件将使用对象存储。'
          : '已切换为本地存储，原有文件保留在原位置。',
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const configured = Boolean(settings?.hasCredentials && settings?.bucket);
  const tested = Boolean(settings?.testedAt);
  const enabled = Boolean(settings?.enabled);

  const steps: SetupStepItem[] = [
    {
      key: 'config',
      title: '1. 保存 COS 桶与密钥',
      detail: configured ? `已配置私有桶 ${settings?.bucket}` : '填写私有桶名称、Endpoint 与密钥',
      status: configured ? 'done' : 'current',
    },
    {
      key: 'test',
      title: '2. 连通性与读写测试',
      detail: tested ? '已通过读写与清理校验' : '修改配置后须先通过连接测试',
      status: tested ? 'done' : configured ? 'current' : 'pending',
    },
    {
      key: 'enable',
      title: '3. 启用腾讯云 COS',
      detail: enabled ? '新上传及生成素材正写入 COS' : '当前使用服务端本地持久卷',
      status: enabled ? 'done' : tested ? 'current' : 'pending',
    },
  ];

  return (
    <PageShell
      title="文件存储"
      description="默认将个人素材保存于服务端本地持久化存储；配置腾讯云 COS 私有桶并测试通过后可启用对象存储。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      {loading && !settings ? (
        <div className="module-loading">
          <Spin />
          <span>正在加载存储配置…</span>
        </div>
      ) : (
        <Space direction="vertical" size={16} className="module-stack">
          <SetupStepper
            steps={steps}
            hint="切换存储模式不会迁移历史文件；每个素材在数据库固定记录实际存储位置与密钥版本。"
          />

          <Card title="当前存储方式">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <Space size={10} wrap>
                <StatusBadge tone={enabled ? 'success' : 'neutral'}>
                  {enabled ? '腾讯云 COS 对象存储' : '本地持久化存储'}
                </StatusBadge>
                <span className="settings-note">
                  {settings?.testedAt
                    ? `最近连接测试：${formatBeijingTime(settings.testedAt)}`
                    : '尚未完成 COS 连接测试'}
                </span>
              </Space>
              <Space size={8}>
                <span>启用腾讯云 COS</span>
                <Switch
                  aria-label="启用腾讯云 COS"
                  checked={enabled}
                  disabled={busy || (!enabled && (!tested || !configured))}
                  onChange={(checked) => void toggleEnabled(checked)}
                />
              </Space>
            </div>
          </Card>

          <Card
            title="腾讯云 COS 配置"
            extra={
              <Space size={8}>
                <Button
                  aria-label="测试 COS 连接"
                  loading={busy}
                  disabled={busy || !configured || enabled}
                  onClick={() => void testConnection()}
                >
                  测试 COS 连接
                </Button>
                <Button
                  type="primary"
                  aria-label="保存 COS 配置"
                  loading={busy}
                  disabled={busy || enabled}
                  onClick={() => void saveConfig()}
                >
                  保存 COS 配置
                </Button>
              </Space>
            }
          >
            <Form layout="vertical" component="div">
              <div className="form-grid">
                <Form.Item label="存储桶名称" required>
                  <Input
                    aria-label="存储桶名称"
                    placeholder="example-1250000000（须含 APPID 后缀）"
                    value={bucket}
                    disabled={busy || enabled}
                    onChange={(e) => setBucket(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="地域" required>
                  <Input
                    aria-label="地域"
                    placeholder="ap-guangzhou"
                    value={region}
                    disabled={busy || enabled}
                    onChange={(e) => setRegion(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="Endpoint 域名" required>
                  <Input
                    aria-label="Endpoint 域名"
                    placeholder="https://example-1250000000.cos.ap-guangzhou.myqcloud.com"
                    value={endpoint}
                    disabled={busy || enabled}
                    onChange={(e) => setEndpoint(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="CDN 加速域名（可选）">
                  <Input
                    aria-label="CDN 加速域名（可选）"
                    placeholder="https://cdn.example.com（配置后将签发公开加速链接）"
                    value={cdnDomain}
                    disabled={busy || enabled}
                    onChange={(e) => setCdnDomain(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="对象前缀" required>
                  <Input
                    aria-label="对象前缀"
                    placeholder="hotel-ai"
                    value={prefix}
                    disabled={busy || enabled}
                    onChange={(e) => setPrefix(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="下载链接有效期（秒）" required>
                  <InputNumber
                    aria-label="下载链接有效期（秒）"
                    min={1}
                    max={3600}
                    precision={0}
                    style={{ width: '100%' }}
                    value={signedUrlTtlSeconds}
                    disabled={busy || enabled}
                    onChange={(v) => setSignedUrlTtlSeconds(typeof v === 'number' ? v : 300)}
                  />
                </Form.Item>
                <Form.Item
                  label="COS SecretId"
                  required={!settings?.hasCredentials}
                  extra={
                    settings?.hasCredentials ? '留空保持已有 SecretId 与 SecretKey 不变' : undefined
                  }
                >
                  <Input.Password
                    aria-label="COS SecretId"
                    placeholder={
                      settings?.hasCredentials ? '已配置密文凭据（留空不变）' : 'AKID...'
                    }
                    value={secretId}
                    disabled={busy || enabled}
                    onChange={(e) => setSecretId(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label="COS SecretKey" required={!settings?.hasCredentials}>
                  <Input.Password
                    aria-label="COS SecretKey"
                    placeholder={
                      settings?.hasCredentials ? '已配置密文凭据（留空不变）' : '请输入 SecretKey'
                    }
                    value={secretKey}
                    disabled={busy || enabled}
                    onChange={(e) => setSecretKey(e.target.value)}
                  />
                </Form.Item>
              </div>
              <Form.Item label="临时凭据 Token（可选）" style={{ marginBottom: 0 }}>
                <Input.Password
                  aria-label="临时凭据 Token（可选）"
                  value={securityToken}
                  disabled={busy || enabled}
                  onChange={(e) => setSecurityToken(e.target.value)}
                />
              </Form.Item>
            </Form>
          </Card>

          <Card size="small" title="连接测试">
            <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
              <span className="settings-note">
                仅执行私有桶校验、临时测试对象上传/读取与删除清理；测试前需先保存并暂不启用 COS。
              </span>
              <Button
                aria-label="执行读写校验"
                loading={busy}
                disabled={busy || !configured || enabled}
                onClick={() => void testConnection()}
              >
                执行读写校验
              </Button>
            </Space>
          </Card>
        </Space>
      )}
    </PageShell>
  );
}

export default StoragePage;
