import { useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Space, Spin, Switch, Table, Tabs } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  AuthActivityPage,
  LoginMethodsView,
  RegistrationPolicyView,
  SmsSettingsView,
} from '../../../../../packages/contracts/src/identity';
import { PageShell } from '../../design-system/components/PageShell';
import { formatBeijingTime } from '../../shared/format';

const registrationFlags = [
  ['enabled', '开放新用户注册'],
  ['phoneEnabled', '手机号注册'],
  ['wechatEnabled', '微信扫码新建账号'],
  ['emailEnabled', '邮箱注册'],
  ['requireBoth', '同时验证手机号和邮箱'],
  ['requireEmail', '注册时必须验证邮箱'],
] as const;

const loginFlags = [
  ['phoneLoginEnabled', '手机号登录'],
  ['emailLoginEnabled', '邮箱登录'],
] as const;

const smsFields = [
  ['secretId', '腾讯云 SecretId'],
  ['appId', '短信 SDK AppID'],
  ['signName', '短信签名'],
  ['registrationTemplate', '注册模板 ID'],
  ['bindingTemplate', '绑定与换绑模板 ID'],
  ['recoveryTemplate', '找回密码模板 ID'],
] as const;

const purposeNames: Record<string, string> = {
  PASSWORD: '账号密码登录',
  PHONE_PASSWORD: '手机号密码登录',
  EMAIL_PASSWORD: '邮箱密码登录',
  WECHAT: '微信认证',
  TEST: '短信试发',
  REGISTER: '注册',
  BIND: '绑定或换绑',
  RECOVERY: '找回密码',
  REGISTER_CODE: '注册邮件',
  BIND_CODE: '绑定邮件',
  WECHAT_REGISTER_CODE: '微信注册邮件',
  RESET_PASSWORD_CODE: '找回密码邮件',
  PASSWORD_RESET: '密码重置通知',
  SMTP_TEST: '邮件试发',
};

function Activity() {
  const [category, setCategory] = useState<AuthActivityPage['items'][number]['category']>('LOGIN');
  const [outcome, setOutcome] = useState<string>();
  const [purpose, setPurpose] = useState<string>();
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<AuthActivityPage>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ category, page: String(page) });
    if (outcome) query.set('outcome', outcome);
    if (purpose) query.set('purpose', purpose);
    if (from) query.set('from', from);
    if (through) query.set('through', through);
    api<AuthActivityPage>('/admin/auth/activity?' + query)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((reason) => {
        if (active) setError(messageOf(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [category, outcome, purpose, from, through, page, revision]);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space wrap>
        <Select
          aria-label="记录类型"
          value={category}
          style={{ minWidth: 135 }}
          onChange={(value) => {
            setCategory(value);
            setPage(1);
            setOutcome(undefined);
            setPurpose(undefined);
            setData(undefined);
          }}
          options={[
            { value: 'LOGIN', label: '用户登录日志' },
            { value: 'SMS', label: '短信发送记录' },
            { value: 'EMAIL', label: '邮件发送记录' },
          ]}
        />
        <Select
          aria-label="结果"
          placeholder="全部结果"
          allowClear
          value={outcome}
          style={{ minWidth: 125 }}
          onChange={(value) => {
            setOutcome(value);
            setPage(1);
          }}
          options={
            category === 'LOGIN'
              ? [
                  { value: 'SUCCEEDED', label: '成功' },
                  { value: 'FAILED', label: '失败' },
                ]
              : [
                  { value: 'ACCEPTED', label: '已受理' },
                  { value: 'FAILED', label: '失败' },
                ]
          }
        />
        <Select
          aria-label="用途"
          placeholder="全部用途"
          allowClear
          value={purpose}
          style={{ minWidth: 155 }}
          onChange={(value) => {
            setPurpose(value);
            setPage(1);
          }}
          options={(category === 'LOGIN'
            ? ['PASSWORD', 'PHONE_PASSWORD', 'EMAIL_PASSWORD', 'WECHAT']
            : category === 'SMS'
              ? ['REGISTER', 'WECHAT', 'BIND', 'RECOVERY', 'TEST']
              : [
                  'REGISTER_CODE',
                  'BIND_CODE',
                  'WECHAT_REGISTER_CODE',
                  'RESET_PASSWORD_CODE',
                  'PASSWORD_RESET',
                  'SMTP_TEST',
                ]
          ).map((value) => ({ value, label: purposeNames[value] }))}
        />
        <Input
          aria-label="起始日期"
          type="date"
          value={from}
          onChange={(event) => {
            setFrom(event.target.value);
            setPage(1);
          }}
        />
        <Input
          aria-label="结束日期"
          type="date"
          value={through}
          onChange={(event) => {
            setThrough(event.target.value);
            setPage(1);
          }}
        />
        <Button onClick={() => setRevision((value) => value + 1)}>刷新</Button>
      </Space>
      {error && <Alert type="error" message={error} />}
      <Table<AuthActivityPage['items'][number]>
        rowKey="id"
        loading={loading}
        dataSource={data?.items ?? []}
        scroll={{ x: 630 }}
        columns={[
          {
            title: '时间',
            dataIndex: 'createdAt',
            render: (value: string) => formatBeijingTime(value, true),
          },
          {
            title: '用途',
            dataIndex: 'purpose',
            render: (value: string) => purposeNames[value] ?? value,
          },
          {
            title: '账号或收件人',
            dataIndex: 'destination',
            render: (value: string) => value || '—',
          },
          {
            title: '结果',
            dataIndex: 'outcome',
            render: (value: string) =>
              value === 'SUCCEEDED' ? '成功' : value === 'ACCEPTED' ? '服务商已受理' : '失败',
          },
          { title: '原因', dataIndex: 'reason', render: (value: string | null) => value ?? '—' },
        ]}
        pagination={{
          current: page,
          pageSize: data?.pageSize ?? 25,
          total: data?.total ?? 0,
          showSizeChanger: false,
          onChange: setPage,
        }}
      />
    </Space>
  );
}

export default function AuthManagementPage() {
  const [registration, setRegistration] = useState<RegistrationPolicyView>();
  const [login, setLogin] = useState<LoginMethodsView>();
  const [sms, setSms] = useState<SmsSettingsView>();
  const [domains, setDomains] = useState('');
  const [secret, setSecret] = useState('');
  const [testNumber, setTestNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setError('');
    setLoading(true);
    try {
      const [policy, methods, config] = await Promise.all([
        api<RegistrationPolicyView>('/admin/auth/registration'),
        api<LoginMethodsView>('/admin/auth/login-methods'),
        api<SmsSettingsView>('/admin/auth/sms'),
      ]);
      setRegistration(policy);
      setLogin(methods);
      setDomains(policy.emailDomains.join('\n'));
      setSms(config);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function save(action: () => Promise<void>, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(message);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }

  const policyContent = registration && (
    <Card>
      <Space direction="vertical" size={18} style={{ width: '100%' }}>
        <p>手机号或邮箱登录关闭时，对应的注册入口会暂停。关闭注册后，已开放的登录方式仍可使用。</p>
        {registrationFlags.map(([key, label]) => (
          <Space key={key}>
            <Switch
              aria-label={label}
              checked={registration[key]}
              disabled={busy}
              onChange={(checked) => setRegistration({ ...registration, [key]: checked })}
            />
            <span>{label}</span>
          </Space>
        ))}
        <label>首次微信扫码验证方式</label>
        <Select
          aria-label="首次微信扫码验证方式"
          value={registration.wechatVerification}
          disabled={busy}
          onChange={(value) => setRegistration({ ...registration, wechatVerification: value })}
          options={[
            { value: 'PHONE', label: '手机号' },
            { value: 'EMAIL', label: '邮箱' },
            { value: 'LEGACY', label: '沿用现有邮件设置' },
          ]}
        />
        <label htmlFor="registration-domains">允许注册的邮箱域名</label>
        <Input.TextArea
          id="registration-domains"
          rows={3}
          value={domains}
          onChange={(event) => setDomains(event.target.value)}
          placeholder="每行一个域名，留空表示不限制"
        />
        <Button
          type="primary"
          loading={busy}
          onClick={() =>
            void save(async () => {
              const {
                revision,
                enabled,
                phoneEnabled,
                emailEnabled,
                wechatEnabled,
                requireBoth,
                requireEmail,
                wechatVerification,
              } = registration;
              const result = await api<RegistrationPolicyView>('/admin/auth/registration', 'PUT', {
                revision,
                enabled,
                phoneEnabled,
                emailEnabled,
                wechatEnabled,
                requireBoth,
                requireEmail,
                wechatVerification,
                emailDomains: domains
                  .split(/[\r\n,，]+/)
                  .map((entry) => entry.trim())
                  .filter(Boolean),
              });
              setRegistration(result);
              setDomains(result.emailDomains.join('\n'));
            }, '注册策略已保存')
          }
        >
          保存注册策略
        </Button>
      </Space>
    </Card>
  );

  const loginContent = login && (
    <Card>
      <Space direction="vertical" size={18} style={{ width: '100%' }}>
        <p>两项都开启时，首页默认显示手机号或用户名登录。用户名始终可用。</p>
        {loginFlags.map(([key, label]) => (
          <Space key={key}>
            <Switch
              aria-label={label}
              checked={login[key]}
              disabled={busy}
              onChange={(checked) => setLogin({ ...login, [key]: checked })}
            />
            <span>{label}</span>
          </Space>
        ))}
        <Button
          type="primary"
          loading={busy}
          onClick={() =>
            void save(async () => {
              setLogin(await api<LoginMethodsView>('/admin/auth/login-methods', 'PUT', login));
            }, '登录方式已保存')
          }
        >
          保存登录方式
        </Button>
      </Space>
    </Card>
  );

  const smsContent = sms && (
    <Card>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Space>
          <Switch
            aria-label="启用短信服务"
            checked={sms.enabled}
            onChange={(enabled) => setSms({ ...sms, enabled })}
          />
          <span>启用短信服务</span>
        </Space>
        <Space>
          <Switch
            aria-label="启用短信找回密码"
            checked={sms.recoveryEnabled}
            onChange={(recoveryEnabled) => setSms({ ...sms, recoveryEnabled })}
          />
          <span>启用短信找回密码</span>
        </Space>
        {smsFields.map(([field, label]) => (
          <label key={field}>
            {label}
            <Input
              value={sms[field] ?? ''}
              onChange={(event) => setSms({ ...sms, [field]: event.target.value })}
            />
          </label>
        ))}
        <label>
          腾讯云 SecretKey
          <Input.Password
            value={secret}
            autoComplete="new-password"
            placeholder={sms.hasSecret ? '留空保留现有密钥' : '输入腾讯云 SecretKey'}
            onChange={(event) => setSecret(event.target.value)}
          />
        </label>
        <span>三种验证码模板都使用一个参数，填写 6 位验证码。</span>
        <Button
          type="primary"
          loading={busy}
          onClick={() =>
            void save(async () => {
              const input = Object.fromEntries(
                smsFields.map(([field]) => [field, sms[field] ?? '']),
              );
              setSms(
                await api<SmsSettingsView>('/admin/auth/sms', 'PUT', {
                  ...input,
                  enabled: sms.enabled,
                  recoveryEnabled: sms.recoveryEnabled,
                  revision: sms.revision,
                  ...(secret ? { secret } : {}),
                }),
              );
              setSecret('');
            }, '短信配置已保存')
          }
        >
          保存短信配置
        </Button>
        <Space wrap>
          <Input
            aria-label="试发手机号"
            type="tel"
            value={testNumber}
            onChange={(event) => setTestNumber(event.target.value)}
            placeholder="大陆手机号"
          />
          <Button
            loading={busy}
            disabled={!sms.hasSecret || !/^(?:\+86)?1[3-9]\d{9}$/.test(testNumber)}
            onClick={() =>
              void save(async () => {
                await api('/admin/auth/sms/test', 'POST', { phone: testNumber });
              }, '服务商已受理测试短信')
            }
          >
            试发短信
          </Button>
        </Space>
      </Space>
    </Card>
  );

  return (
    <PageShell title="注册与账号安全" description="管理注册和登录方式、短信服务及认证记录。">
      {error && <Alert type="error" message={error} />}
      {notice && <Alert type="success" message={notice} />}
      {loading ? (
        <Spin />
      ) : !registration || !login || !sms ? (
        <Button onClick={() => void load()}>重新读取</Button>
      ) : (
        <Tabs
          items={[
            { key: 'policy', label: '注册策略', children: policyContent },
            { key: 'login', label: '登录方式', children: loginContent },
            { key: 'sms', label: '短信服务', children: smsContent },
            { key: 'activity', label: '登录与发送记录', children: <Activity /> },
          ]}
        />
      )}
    </PageShell>
  );
}
