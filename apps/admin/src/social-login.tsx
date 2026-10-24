import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Skeleton,
  Space,
  Switch,
  Tabs,
} from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type { SocialLoginView } from '../../../packages/contracts/src/social-login';
import { Icon, PageHeading, StatusTag } from './ui';

type Fields = { appId: string; appSecret?: string };
type Action =
  { kind: 'save'; fields: Fields } | { kind: 'enabled'; enabled: boolean } | { kind: 'test' };
export default function SocialLogin() {
  const [form] = Form.useForm<Fields>();
  const [settings, setSettings] = useState<SocialLoginView>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action>();
  const [password, setPassword] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [task, setTask] = useState<{ id: string; launchUrl: string; state: string }>();
  function accept(value: SocialLoginView) {
    setSettings(value);
    form.setFieldsValue({ appId: value.appId, appSecret: '' });
  }
  async function refresh() {
    setLoading(true);
    setError('');
    try {
      accept(await api<SocialLoginView>('/admin/social-login/wechat'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!task || ['DONE', 'FAILED', 'CANCELLED'].includes(task.state)) return;
    let active = true;
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      void api<{ state: string; error: string | null }>(
        `/admin/social-login/wechat/test/${task.id}`,
      )
        .then(async (result) => {
          if (!active) return;
          setTask((current) =>
            current?.id === task.id ? { ...current, state: result.state } : current,
          );
          if (result.state === 'DONE') {
            setNotice('扫码验证通过，可以启用微信登录。');
            accept(await api<SocialLoginView>('/admin/social-login/wechat'));
          } else if (['FAILED', 'CANCELLED'].includes(result.state))
            setError('本次扫码验证未完成或已失效，请核对应用密钥和回调域名后重新测试。');
        })
        .catch((e) => {
          if (active) setError(messageOf(e));
        })
        .finally(() => {
          running = false;
        });
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [task]);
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
    setError('');
    const proof = { revision: settings.revision, currentPassword: password };
    try {
      if (action.kind === 'test') {
        const result = await api<{ id: string; launchUrl: string }>(
          '/admin/social-login/wechat/test',
          'POST',
          proof,
        );
        setTask({ ...result, state: 'CREATED' });
        setSettings(await api<SocialLoginView>('/admin/social-login/wechat'));
        setNotice('测试已创建，请打开扫码页面完成微信授权。');
      } else {
        accept(
          await api<SocialLoginView>(
            action.kind === 'save'
              ? '/admin/social-login/wechat'
              : '/admin/social-login/wechat/enabled',
            action.kind === 'save' ? 'PATCH' : 'POST',
            action.kind === 'save'
              ? {
                  ...proof,
                  appId: action.fields.appId,
                  ...(action.fields.appSecret ? { appSecret: action.fields.appSecret } : {}),
                }
              : { ...proof, enabled: action.enabled },
          ),
        );
        setTask(undefined);
        setNotice(
          action.kind === 'save'
            ? '配置已保存，请完成扫码验证后启用。'
            : action.enabled
              ? '微信登录已启用。'
              : '微信登录已停用。',
        );
      }
      setAction(undefined);
      setPassword('');
    } catch (e) {
      setDialogError(messageOf(e));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="第三方登录"
        description="配置微信登录，并将微信身份关联到平台账号。"
        actions={
          <Button
            icon={<Icon name="refresh" />}
            disabled={busy}
            loading={loading}
            onClick={() => void refresh()}
          >
            刷新配置
          </Button>
        }
      />
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Tabs items={[{ key: 'wechat', label: '微信登录' }]} />
      {loading ? (
        <Skeleton active />
      ) : (
        settings && (
          <Space direction="vertical" size="large" className="module-stack">
            <Card>
              <div className="setting-switch-row">
                <div>
                  <h2 className="social-provider-title">
                    微信开放平台 · 网站应用{' '}
                    <StatusTag tone={settings.enabled ? 'success' : 'neutral'}>
                      {settings.enabled ? '已启用' : '未启用'}
                    </StatusTag>
                  </h2>
                  <p className="settings-note">用户端登录使用微信扫码授权。</p>
                </div>
                <Space>
                  <span>启用微信登录</span>
                  <Switch
                    aria-label="启用微信登录"
                    checked={settings.enabled}
                    disabled={busy || (!settings.enabled && !settings.testedAt)}
                    onChange={(enabled) => confirm({ kind: 'enabled', enabled })}
                  />
                </Space>
              </div>
            </Card>
            <Card
              title="应用配置"
              extra={<StatusTag>{settings.configured ? '已保存' : '未配置'}</StatusTag>}
            >
              <Form
                form={form}
                layout="vertical"
                onFinish={(fields) => confirm({ kind: 'save', fields })}
                disabled={busy || settings.enabled}
              >
                <div className="form-grid">
                  <Form.Item
                    name="appId"
                    label="AppID"
                    rules={[
                      {
                        required: true,
                        pattern: /^wx[a-zA-Z0-9]{16}$/,
                        message: '请输入网站应用 AppID（wx 开头，共 18 位）',
                      },
                    ]}
                  >
                    <Input autoComplete="off" maxLength={18} placeholder="wx1234567890abcdef" />
                  </Form.Item>
                  <Form.Item
                    name="appSecret"
                    label="AppSecret"
                    extra={
                      settings.hasSecret
                        ? '已加密保存；留空保留原值。'
                        : '仅在服务端加密保存，不会回显。'
                    }
                    rules={[
                      { required: !settings.hasSecret, message: '请填写 AppSecret' },
                      { pattern: /^[a-zA-Z0-9]{32}$/, message: 'AppSecret 为 32 位字母或数字' },
                    ]}
                  >
                    <Input.Password
                      autoComplete="new-password"
                      placeholder={settings.hasSecret ? '已配置，留空保留' : '输入 AppSecret'}
                      maxLength={32}
                    />
                  </Form.Item>
                </div>
                <Form.Item label="授权回调地址" htmlFor="social-callback-url">
                  <Input
                    id="social-callback-url"
                    value={settings.callbackUrl}
                    readOnly
                    disabled={false}
                    addonAfter={
                      <Button
                        type="text"
                        size="small"
                        disabled={false}
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(settings.callbackUrl)
                            .then(() => setNotice('回调地址已复制。'))
                            .catch(() => setError('浏览器无法自动复制，请手动复制回调地址。'));
                        }}
                      >
                        复制
                      </Button>
                    }
                  />
                </Form.Item>
                <p className="settings-note">
                  由用户端入口自动生成。在微信开放平台配置回调域名：
                  <strong>{settings.callbackDomain}</strong>。实际授权使用已审核的网站应用及 HTTPS
                  公网域名。
                </p>
                <Space wrap>
                  <Button type="primary" htmlType="submit">
                    保存配置
                  </Button>
                  <Button
                    htmlType="button"
                    disabled={busy || settings.enabled || !settings.configured}
                    onClick={() => confirm({ kind: 'test' })}
                  >
                    扫码验证配置
                  </Button>
                  <StatusTag tone={settings.testedAt ? 'success' : 'neutral'}>
                    {settings.testedAt ? '扫码验证通过' : '未完成扫码验证'}
                  </StatusTag>
                </Space>
                {settings.testedAt && (
                  <p className="settings-note">
                    最近验证：
                    {new Date(settings.testedAt).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                    })}
                    （北京时间）
                  </p>
                )}
                <p className="settings-note">修改配置前先停用。保存及启停需确认管理员密码。</p>
              </Form>
            </Card>
            {task && (
              <Card title="扫码验证">
                <p>
                  状态：
                  {task.state === 'DONE'
                    ? '验证通过'
                    : ['FAILED', 'CANCELLED'].includes(task.state)
                      ? '未完成'
                      : '等待微信授权'}
                </p>
                {!['DONE', 'FAILED', 'CANCELLED'].includes(task.state) && (
                  <Button href={task.launchUrl} target="_blank" rel="noopener noreferrer">
                    打开扫码测试页面
                  </Button>
                )}
                <p className="settings-note">
                  测试有效期 10 分钟。完成后返回此页查看结果；只验证配置，不关联或登录平台账号。
                </p>
              </Card>
            )}
            <Card title="账号关联规则">
              <Descriptions
                column={1}
                items={[
                  { key: 'first', label: '首次微信登录', children: '选择关联已有账号或注册新账号' },
                  { key: 'account', label: '平台账号', children: '沿用原有订阅、积分和历史记录' },
                  { key: 'email', label: '邮件验证', children: '遵循平台现有邮件验证策略' },
                ]}
              />
              <p className="settings-note">
                此配置用于用户端登录。微信支付在套餐与积分中单独配置。
              </p>
            </Card>
          </Space>
        )
      )}
      <Modal
        title="确认微信登录配置操作"
        open={Boolean(action)}
        onCancel={() => {
          if (!busy) {
            setAction(undefined);
            setPassword('');
          }
        }}
        footer={null}
        destroyOnHidden
      >
        {dialogError && <Alert type="error" showIcon message={dialogError} />}
        <Form layout="vertical" onFinish={() => void execute()}>
          <Form.Item label="当前管理员密码" htmlFor="social-current-password" required>
            <Input.Password
              id="social-current-password"
              autoComplete="current-password"
              value={password}
              maxLength={128}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy} disabled={!password}>
            确认
          </Button>
        </Form>
      </Modal>
    </>
  );
}
