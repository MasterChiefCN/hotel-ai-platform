import { useEffect, useState } from 'react';
import { Alert, Avatar, Button, Input, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  adminUserPageSizes,
  type AdminUserFilter,
  type AdminUserPage,
  type UserView,
} from '../../../../../packages/contracts/src/identity';
import { FilterBar } from '../../design-system/components/FilterBar';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime, formatUserContacts } from '../../shared/format';
import { toast } from '../../shared/toast';
import { User360Drawer } from './User360Drawer';

export function UsersPage({
  currentUser,
  onGroups,
}: {
  currentUser: UserView;
  onGroups: () => void;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<AdminUserFilter>('ALL');
  const [data, setData] = useState<AdminUserPage>();
  const [reloadVersion, setReloadVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [drawerUser, setDrawerUser] = useState<UserView | null>(null);

  function reload() {
    setReloadVersion((version) => version + 1);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize), filter });
    if (searchTerm) qs.set('search', searchTerm);
    void api<AdminUserPage>(`/admin/users?${qs.toString()}`)
      .then((result) => {
        if (!active) return;
        setData(result);
        if (result.page !== page) setPage(result.page);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, pageSize, searchTerm, filter, reloadVersion]);

  async function patchUser(
    target: UserView,
    patch: { platformRole?: 'USER' | 'ADMIN'; status?: 'ACTIVE' | 'DISABLED' },
  ) {
    setBusyId(target.id);
    setError('');
    try {
      const res = await api<{ message: string }>(`/admin/users/${target.id}`, 'PATCH', patch);
      reload();
      toast.success(res.message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <PageShell
      title="用户管理"
      description="管理平台账号状态、管理员角色权限，并点击用户名查看积分订阅与素材配额档案。"
      actions={<Button onClick={onGroups}>用户组</Button>}
    >
      {error && <Alert type="error" showIcon message={error} />}

      <div className="panel-surface list-panel">
        <FilterBar
          title="平台用户"
          count={data?.counts?.ALL}
          pills={[
            { key: 'ALL', label: '全部', count: data?.counts?.ALL },
            {
              key: 'ADMIN',
              label: '管理员',
              count: data?.counts?.ADMIN,
            },
            {
              key: 'USER',
              label: '普通用户',
              count: data?.counts?.USER,
            },
            {
              key: 'DISABLED',
              label: '已停用',
              count: data?.counts?.DISABLED,
            },
          ]}
          activePill={filter}
          onPillChange={(key) => {
            setPage(1);
            setFilter(key as AdminUserFilter);
          }}
          controls={
            <Space size={8}>
              <Input.Search
                aria-label="搜索用户名或邮箱"
                placeholder="搜索用户名或邮箱…"
                allowClear
                style={{ width: 240 }}
                value={searchInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchInput(val);
                  if (!val) {
                    setPage(1);
                    setSearchTerm('');
                  }
                }}
                onSearch={(val) => {
                  setPage(1);
                  setSearchTerm(val.trim());
                }}
              />
              <Button icon={<Icon name="refresh" size={14} />} loading={loading} onClick={reload}>
                刷新
              </Button>
            </Space>
          }
        />

        <Table<UserView>
          rowKey="id"
          loading={loading}
          dataSource={data?.items ?? []}
          pagination={{
            current: data?.page ?? page,
            total: data?.total ?? 0,
            pageSize,
            showSizeChanger: true,
            pageSizeOptions: [...adminUserPageSizes],
            showTotal: (t) => `共 ${t} 位用户`,
            onChange: (nextPage, nextSize) => {
              setPage(nextSize === pageSize ? nextPage : 1);
              setPageSize(nextSize);
            },
          }}
          columns={[
            {
              title: '用户',
              key: 'username',
              render: (_, row) => (
                <button
                  type="button"
                  className="user-name user-name-trigger"
                  onClick={() => setDrawerUser(row)}
                >
                  <span aria-hidden="true">
                    <Avatar size={32}>{row.username[0]?.toUpperCase() ?? 'U'}</Avatar>
                  </span>
                  <span>
                    <strong>{row.username}</strong>
                    <small>{formatUserContacts(row)}</small>
                  </span>
                </button>
              ),
            },
            {
              title: '角色',
              key: 'role',
              width: 110,
              render: (_, row) => (
                <StatusBadge tone={row.platformRole === 'ADMIN' ? 'success' : 'neutral'}>
                  {row.platformRole === 'ADMIN' ? '管理员' : '普通用户'}
                </StatusBadge>
              ),
            },
            {
              title: '状态',
              key: 'status',
              width: 110,
              render: (_, row) => (
                <StatusBadge tone={row.status === 'ACTIVE' ? 'success' : 'error'}>
                  {row.status === 'ACTIVE' ? '正常' : '已停用'}
                </StatusBadge>
              ),
            },
            {
              title: '注册时间',
              dataIndex: 'createdAt',
              key: 'createdAt',
              width: 170,
              render: (v: string) => formatBeijingTime(v),
            },
            {
              title: '操作',
              key: 'actions',
              width: 240,
              render: (_, row) => {
                const isSelf = row.id === currentUser.id;
                const busy = busyId === row.id;
                return (
                  <Space size={12}>
                    <Button
                      type="text"
                      size="small"
                      disabled={busy || isSelf}
                      onClick={() =>
                        void patchUser(row, {
                          status: row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                        })
                      }
                    >
                      {row.status === 'ACTIVE' ? '停用' : '启用'}
                    </Button>
                    <Button
                      type="text"
                      size="small"
                      disabled={busy || isSelf}
                      onClick={() =>
                        void patchUser(row, {
                          platformRole: row.platformRole === 'ADMIN' ? 'USER' : 'ADMIN',
                        })
                      }
                    >
                      {row.platformRole === 'ADMIN' ? '撤销平台管理员' : '设为平台管理员'}
                    </Button>
                    <Button type="text" size="small" onClick={() => setDrawerUser(row)}>
                      档案
                    </Button>
                  </Space>
                );
              },
            },
          ]}
        />
      </div>

      <User360Drawer
        user={drawerUser}
        currentUserId={currentUser.id}
        onClose={() => setDrawerUser(null)}
        onUserUpdated={(updated) => {
          setDrawerUser(updated);
          reload();
        }}
      />
    </PageShell>
  );
}

export default UsersPage;
