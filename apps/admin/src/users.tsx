import { useEffect, useState } from 'react';
import { Alert, Avatar, Button, Input, Modal, Space, Table, Tag } from 'antd';
import { Icon, PageHeading } from './ui';
import { api, messageOf } from '../../../packages/client/src';
import type { UserView } from '../../../packages/contracts/src/identity';
export default function Users({ currentUser }: { currentUser: UserView }) {
  const [data, setData] = useState<{ items: UserView[]; total: number }>({ items: [], total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [change, setChange] = useState<{
    user: UserView;
    field: 'status' | 'platformRole';
    value: string;
  }>();
  const [password, setPassword] = useState('');
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<typeof data>(`/admin/users?page=${page}&search=${encodeURIComponent(search)}`)
      .then((v) => {
        if (!cancelled) setData(v);
      })
      .catch((e) => {
        if (!cancelled) setError(messageOf(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, search, revision]);
  async function save() {
    if (!change) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/users/${change.user.id}`, 'PATCH', {
        [change.field]: change.value,
        currentPassword: password,
      });
      setChange(undefined);
      setPassword('');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="用户管理"
        description="管理平台账号、账户状态与访问权限。"
        actions={
          <Button
            icon={<Icon name="refresh" size={17} />}
            loading={loading}
            onClick={() => setRevision((v) => v + 1)}
          >
            刷新用户
          </Button>
        }
      />
      <Space className="module-stack" direction="vertical" size="large">
        {error && <Alert type="error" showIcon message={error} />}
        <div className="module-toolbar">
          <p>
            全部用户 <span className="count-label">{data.total}</span>
          </p>
          <Input.Search
            aria-label="搜索用户"
            placeholder="搜索用户名或邮箱"
            onSearch={(v) => {
              setSearch(v);
              setPage(1);
            }}
            allowClear
            enterButton="搜索"
          />
        </div>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={data.items}
          scroll={{ x: 820 }}
          pagination={{
            current: page,
            total: data.total,
            pageSize: 20,
            showSizeChanger: false,
            onChange: setPage,
          }}
          columns={[
            {
              title: '用户名',
              dataIndex: 'username',
              render: (v: string) => (
                <span className="user-name">
                  <Avatar size={30} aria-hidden="true">
                    {v[0].toUpperCase()}
                  </Avatar>
                  <strong>{v}</strong>
                </span>
              ),
            },
            { title: '邮箱', dataIndex: 'email', render: (v: string | null) => v ?? '未绑定' },
            {
              title: '平台角色',
              dataIndex: 'platformRole',
              render: (v: string) => (
                <Tag color={v === 'ADMIN' ? 'blue' : 'default'}>
                  {v === 'ADMIN' ? '平台管理员' : '普通用户'}
                </Tag>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              render: (v: string) => (
                <Tag color={v === 'ACTIVE' ? 'success' : 'default'}>
                  {v === 'ACTIVE' ? '正常' : '停用'}
                </Tag>
              ),
            },
            {
              title: '操作',
              width: 260,
              render: (_: unknown, user: UserView) =>
                user.id === currentUser.id ? (
                  <span className="current-account">当前账号</span>
                ) : (
                  <Space wrap>
                    <Button
                      onClick={() =>
                        setChange({
                          user,
                          field: 'status',
                          value: user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                        })
                      }
                    >
                      {user.status === 'ACTIVE' ? '停用' : '启用'}
                    </Button>
                    <Button
                      onClick={() =>
                        setChange({
                          user,
                          field: 'platformRole',
                          value: user.platformRole === 'ADMIN' ? 'USER' : 'ADMIN',
                        })
                      }
                    >
                      {user.platformRole === 'ADMIN' ? '撤销平台管理员' : '设为平台管理员'}
                    </Button>
                  </Space>
                ),
            },
          ]}
        />
        <p className="settings-note">
          普通用户管理自己的账号；平台管理员管理全部用户与平台配置。调整账号状态或角色后，该用户原有会话立即失效。
        </p>
        <Modal
          title={`确认修改 ${change?.user.username ?? ''} 的账号权限`}
          open={Boolean(change)}
          onCancel={() => {
            setChange(undefined);
            setPassword('');
          }}
          onOk={save}
          confirmLoading={busy}
          okButtonProps={{ disabled: !password }}
        >
          <p>此操作将吊销该账号现有会话。授予平台管理员意味着可以管理全平台用户与 SMTP 配置。</p>
          <label>
            输入当前管理员密码
            <Input.Password
              aria-label="当前管理员密码"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {error && <Alert type="error" message={error} />}
        </Modal>
      </Space>
    </>
  );
}
