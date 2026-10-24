import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Skeleton,
  Space,
  Switch,
  Tag,
} from 'antd';
import { api, ApiError, messageOf } from '../../../packages/client/src';
import type { StorageView } from '../../../packages/contracts/src/storage';
import { Icon, PageHeading } from './ui';
import { isCosEndpoint, normalizeStorageDomain } from '../../../packages/storage/src/domains';

type Fields = {
  bucket: string;
  region: string;
  endpoint: string;
  cdnDomain?: string;
  prefix: string;
  signedUrlTtlSeconds: number;
  secretId?: string;
  secretKey?: string;
  securityToken?: string;
};
type Action =
  | { kind: 'save'; fields: Fields }
  | { kind: 'test' }
  | { kind: 'toggle'; enabled: boolean }
  | { kind: 'references'; referenceRetentionDays: number };
export default function Storage() {
  const [form] = Form.useForm<Fields>();
  const [referenceForm] = Form.useForm<{
    referenceRetentionDays: number;
  }>();
  const [settings, setSettings] = useState<StorageView>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<Action>();
  const [password, setPassword] = useState('');
  const [dialogError, setDialogError] = useState('');
  function accept(value: StorageView) {
    setSettings(value);
    referenceForm.setFieldsValue({
      referenceRetentionDays: value.referenceRetentionDays,
    });
    form.setFieldsValue({
      bucket: value.bucket,
      region: value.region,
      endpoint: value.endpoint,
      cdnDomain: value.cdnDomain ?? '',
      prefix: value.prefix,
      signedUrlTtlSeconds: value.signedUrlTtlSeconds,
      secretId: '',
      secretKey: '',
      securityToken: '',
    });
  }
  async function refresh() {
    setLoading(true);
    setError('');
    try {
      accept(await api<StorageView>('/admin/storage'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  function confirm(next: Action) {
    setPassword('');
    setDialogError('');
    setAction(next);
  }
  async function execute() {
    if (!settings || !action) return;
    setBusy(true);
    setDialogError('');
    setNotice('');
    try {
      let body: Record<string, unknown> = {
        revision: settings.revision,
        currentPassword: password,
      };
      if (action.kind === 'save') {
        const { secretId, secretKey, securityToken, ...configuration } = action.fields;
        body = {
          ...body,
          enabled: false,
          configuration,
          ...(secretId && secretKey
            ? { credentials: { secretId, secretKey, ...(securityToken ? { securityToken } : {}) } }
            : {}),
        };
      } else if (action.kind === 'toggle') body.enabled = action.enabled;
      else if (action.kind === 'references')
        body = {
          ...body,
          referenceRetentionDays: action.referenceRetentionDays,
        };
      const result = await api<StorageView>(
        action.kind === 'references'
          ? '/admin/storage/references'
          : action.kind === 'test'
            ? '/admin/storage/test'
            : '/admin/storage',
        'POST',
        body,
      );
      accept(result);
      setAction(undefined);
      setPassword('');
      setNotice(
        action.kind === 'references'
          ? '参考图保留策略已保存；新提交使用新策略，已有文件不会因缩短配置立即删除。'
          : action.kind === 'test'
            ? '连接测试通过，可以开启腾讯云 COS。'
            : action.kind === 'save'
              ? 'COS 配置已保存，请测试连接后启用。'
              : result.enabled
                ? '已启用腾讯云 COS，后续新文件将使用对象存储。'
                : '已切换为本地存储，原有文件保留在原位置。',
      );
    } catch (e) {
      setDialogError(messageOf(e));
      setPassword('');
      // 失败测试会使旧测试记录失效；刷新版本但保留用户正在编辑的表单。
      try {
        if (action.kind === 'test' && e instanceof ApiError && e.status === 400)
          setSettings(await api<StorageView>('/admin/storage'));
      } catch {
        /* 保留原错误供用户重试。 */
      }
    } finally {
      setBusy(false);
    }
  }
  const credentialRule = () => ({
    validator: async () => {
      const { secretId, secretKey, securityToken } = form.getFieldsValue();
      if (
        (secretId || secretKey || securityToken || !settings?.hasCredentials) &&
        (!secretId || !secretKey)
      )
        throw new Error('请同时填写 SecretId 和 SecretKey');
    },
  });
  const domainRule = (endpoint: boolean) => ({
    validator: async (_rule: unknown, value: string | undefined) => {
      if (!value?.trim() && !endpoint) return;
      const domain = normalizeStorageDomain(value ?? '');
      if (
        endpoint &&
        !isCosEndpoint(domain, form.getFieldValue('bucket'), form.getFieldValue('region'))
      )
        throw new Error('填写与存储桶、地域匹配的腾讯云 COS 源站域名');
    },
  });
  return (
    <>
      <PageHeading
        title="文件存储"
        description="默认将文件保存在服务器，按需配置并启用腾讯云 COS。"
        actions={
          <Button
            icon={<Icon name="refresh" size={17} />}
            disabled={busy}
            loading={loading}
            onClick={() => void refresh()}
          >
            刷新配置
          </Button>
        }
      />
      <Space className="module-stack" direction="vertical" size="large">
        {error && <Alert type="error" showIcon message={error} />}
        {notice && <Alert type="success" showIcon message={notice} />}
        {loading ? (
          <Card>
            <Skeleton active paragraph={{ rows: 5 }} />
          </Card>
        ) : (
          settings && (
            <>
              <Card
                title="当前存储方式"
                extra={
                  <Tag color={settings.enabled ? 'blue' : 'default'}>
                    {settings.enabled ? '腾讯云 COS' : '本地存储'}
                  </Tag>
                }
              >
                <div className="setting-switch-row">
                  <div>
                    <strong>启用腾讯云 COS</strong>
                    <p className="settings-note">
                      关闭时，新文件写入本地持久化目录；开启后，新文件写入已配置的私有桶。
                    </p>
                  </div>
                  <Switch
                    aria-label="启用腾讯云 COS"
                    checked={settings.enabled}
                    disabled={busy || loading || (!settings.enabled && !settings.testedAt)}
                    onChange={(enabled) => confirm({ kind: 'toggle', enabled })}
                  />
                </div>
                <p className="settings-note">
                  切换不会迁移或删除已有文件。请同时备份数据库、本地存储卷及部署密钥；COS
                  原文件仍需保留访问权限。
                </p>
              </Card>
              <Card title="参考图保留与清理">
                <p className="settings-note">
                  未提交的参考图保留 24
                  小时；已使用参考图从最后一次请求结束起计算保留期。排队、执行中的文件暂不删除。生成结果图片不受此策略影响。
                </p>
                <p>
                  待清理 {settings.referenceCleanup?.pending ?? '—'} · 失败待重试{' '}
                  {settings.referenceCleanup?.failed ?? '—'}
                </p>
                <Form
                  form={referenceForm}
                  name="reference-policy"
                  layout="vertical"
                  disabled={busy}
                  onFinish={(values) => confirm({ kind: 'references', ...values })}
                >
                  <div className="form-grid">
                    <Form.Item
                      name="referenceRetentionDays"
                      label="已使用参考图保留天数"
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={1} max={30} precision={0} />
                    </Form.Item>
                  </div>
                  <p className="settings-note">
                    公开 CDN 链接不会按文件到期时间自动失效。建议为 /users/*/references/
                    下的文件单独配置短缓存（如 5 分钟）。源文件删除后，CDN 缓存按云端 TTL
                    自行过期，浏览器或已下载的副本不受文件删除影响。
                  </p>
                  <Button type="primary" htmlType="submit" disabled={busy}>
                    保存参考图策略
                  </Button>
                </Form>
              </Card>
              <Card title="腾讯云 COS 配置">
                <Alert
                  type="info"
                  showIcon
                  message="保存配置 → 测试连接 → 开启 COS"
                  description="仅使用腾讯云官方地域和私有桶，不需要在部署脚本中填写云凭据。COS 启用期间请先停用，再修改配置。"
                />
                <Form
                  form={form}
                  name="cos-config"
                  layout="vertical"
                  disabled={settings.enabled || busy}
                  onFinish={(fields) => confirm({ kind: 'save', fields })}
                >
                  <div className="form-grid storage-form-grid">
                    <Form.Item
                      label="存储桶名称"
                      name="bucket"
                      rules={[
                        {
                          required: true,
                          pattern: /^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$/,
                          message: '填写包含 APPID 后缀的桶名称',
                        },
                      ]}
                    >
                      <Input placeholder="hotel-assets-1250000000" />
                    </Form.Item>
                    <Form.Item
                      label="地域"
                      name="region"
                      rules={[{ required: true, pattern: /^[a-z]{2}(-[a-z0-9]+)+$/ }]}
                    >
                      <Input placeholder="ap-guangzhou" />
                    </Form.Item>
                    <Form.Item
                      label="Endpoint 域名"
                      name="endpoint"
                      dependencies={['bucket', 'region']}
                      rules={[
                        { required: true, message: '请填写 Endpoint 域名' },
                        domainRule(true),
                      ]}
                      extra="填写桶的 HTTPS 源站域名。上传、删除始终走此域名；未配置 CDN 时下载也走此域名。"
                    >
                      <Input
                        placeholder="https://hotel-assets-1250000000.cos.ap-guangzhou.myqcloud.com"
                        maxLength={270}
                      />
                    </Form.Item>
                    <Form.Item
                      label="CDN 加速域名（可选）"
                      name="cdnDomain"
                      rules={[domainRule(false)]}
                      extra="公开 CDN 域名，留空使用 Endpoint 下载。配置后，文件通过 CDN 公开链接访问，无需签名。"
                    >
                      <Input placeholder="https://cdn.example.com" maxLength={270} />
                    </Form.Item>
                    <Form.Item
                      label="对象前缀"
                      name="prefix"
                      rules={[{ required: true, pattern: /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/ }]}
                    >
                      <Input maxLength={80} />
                    </Form.Item>
                    <Form.Item
                      label="下载链接有效期（秒）"
                      name="signedUrlTtlSeconds"
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={1} max={3600} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item
                      label="COS SecretId"
                      name="secretId"
                      dependencies={['secretKey', 'securityToken']}
                      rules={[credentialRule]}
                    >
                      <Input.Password
                        autoComplete="new-password"
                        placeholder={
                          settings.hasCredentials ? '已保存，留空保持原值' : '填写 SecretId'
                        }
                      />
                    </Form.Item>
                    <Form.Item
                      label="COS SecretKey"
                      name="secretKey"
                      dependencies={['secretId', 'securityToken']}
                      rules={[credentialRule]}
                    >
                      <Input.Password
                        autoComplete="new-password"
                        placeholder={
                          settings.hasCredentials ? '已保存，留空保持原值' : '填写 SecretKey'
                        }
                      />
                    </Form.Item>
                  </div>
                  <Form.Item
                    label="临时凭据 Token（可选）"
                    name="securityToken"
                    extra={
                      settings.hasSecurityToken
                        ? '已配置临时凭据。更新或清除 Token 时，请同时重新填写 SecretId 和 SecretKey；只填写其他配置会保留原凭据。'
                        : '使用临时凭据时填写 Token，并在到期前手动更新；自动轮换尚未接入。'
                    }
                  >
                    <Input.Password autoComplete="new-password" />
                  </Form.Item>
                  <p className="settings-note">
                    所有云凭据仅保存加密密文，不会回显。建议使用受限子账号；测试需要 GetBucketACL
                    及应用前缀下 PutObject、GetObject、DeleteObject 权限。
                  </p>
                  <p className="settings-note">
                    使用公开 CDN 时，请在腾讯云完成域名绑定、HTTPS 和私有桶回源授权。连接测试只验证
                    Endpoint 的桶权限及文件读写，不验证 CDN 的解析、缓存和回源配置。
                  </p>
                  <Button type="primary" htmlType="submit">
                    保存 COS 配置
                  </Button>
                </Form>
              </Card>
              <Card title="连接测试">
                <Descriptions
                  size="small"
                  column={1}
                  items={[
                    {
                      key: 'test',
                      label: '最近通过测试',
                      children: settings.testedAt
                        ? new Date(settings.testedAt).toLocaleString()
                        : '尚未通过',
                    },
                  ]}
                />
                <p className="settings-note">
                  测试已保存的配置，检查私有桶并上传、读取、删除一个小文件，可能产生少量云请求费用。配置变更后须重新测试。
                </p>
                <Button
                  disabled={!settings.hasCredentials || settings.enabled || busy}
                  onClick={() => confirm({ kind: 'test' })}
                >
                  测试 COS 连接
                </Button>
              </Card>
            </>
          )
        )}
      </Space>
      <Modal
        title={
          action?.kind === 'references'
            ? '确认保存参考图策略'
            : action?.kind === 'test'
              ? '确认测试 COS 连接'
              : action?.kind === 'toggle'
                ? action.enabled
                  ? '确认启用腾讯云 COS'
                  : '确认切换本地存储'
                : '确认保存 COS 配置'
        }
        open={Boolean(action)}
        confirmLoading={busy}
        okText="确认操作"
        okButtonProps={{ disabled: !password }}
        closable={!busy}
        maskClosable={!busy}
        keyboard={!busy}
        onOk={() => void execute()}
        onCancel={() => {
          if (!busy) {
            setAction(undefined);
            setPassword('');
            setDialogError('');
          }
        }}
      >
        <p>
          {action?.kind === 'references'
            ? '新提交的参考图使用此保留期；已有文件不会因缩短策略立即删除。源文件删除后，CDN 缓存按自身 TTL 过期。'
            : action?.kind === 'test'
              ? '将向腾讯云发起小文件读写与清理请求，仅验证已保存的配置。'
              : action?.kind === 'save'
                ? '保存后连接测试记录将失效，本地存储继续生效；通过测试后可开启 COS。'
                : '仅改变后续新文件的存储位置，已有文件不会自动迁移或删除。'}
        </p>
        <label>
          当前管理员密码
          <Input.Password
            aria-label="存储操作确认密码"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onPressEnter={() => {
              if (password && !busy) void execute();
            }}
          />
        </label>
        {dialogError && <Alert type="error" showIcon message={dialogError} />}
      </Modal>
    </>
  );
}
