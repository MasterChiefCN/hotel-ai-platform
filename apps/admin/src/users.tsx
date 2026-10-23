import { useEffect, useState } from 'react';
import { Alert, Button, Input, Modal, Space, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type { UserView } from '../../../packages/contracts/src/identity';
export default function Users({ currentUser }: { currentUser: UserView }) {
  const [data, setData] = useState<{ items: UserView[]; total: number }>({ items: [], total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState<{
    user: UserView;
    field: 'status' | 'platformRole';
    value: string;
  }>();
  const [password, setPassword] = useState('');
  useEffect(() => {
    let cancelled = false;
    api<typeof data>(`/admin/users?page=${page}&search=${encodeURIComponent(search)}`)
      .then((v) => {
        if (!cancelled) setData(v);
      })
      .catch((e) => {
        if (!cancelled) setError(messageOf(e));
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
    <Space direction="vertical" style={{ width: '100%' }} size="large">
      {error && <Alert type="error" message={error} />}
      <Alert
        type="info"
        message="平台权限和酒店权限独立"
        description="平台管理员管理账号和平台配置；工作空间角色由酒店组织的所有者分配。账号状态或平台角色调整后，原有登录会话立即失效。"
      />
      <Input.Search
        aria-label="搜索用户"
        placeholder="搜索用户名或邮箱"
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
        }}
        allowClear
      />
      <Table
        rowKey="id"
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
          { title: '用户名', dataIndex: 'username' },
          { title: '邮箱', dataIndex: 'email', render: (v: string | null) => v ?? '未绑定' },
          {
            title: '平台角色',
            dataIndex: 'platformRole',
            render: (v: string) => (
              <Tag color={v === 'ADMIN' ? 'gold' : 'default'}>
                {v === 'ADMIN' ? '平台管理员' : '普通用户'}
              </Tag>
            ),
          },
          {
            title: '状态',
            dataIndex: 'status',
            render: (v: string) => (v === 'ACTIVE' ? '正常' : '停用'),
          },
          {
            title: '操作',
            render: (_: unknown, user: UserView) =>
              user.id === currentUser.id ? (
                '当前账号'
              ) : (
                <Space>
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
  );
}
