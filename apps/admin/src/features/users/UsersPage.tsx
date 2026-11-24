import { useEffect, useMemo, useState } from 'react';
import { Alert, Avatar, Button, Input, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { UserView } from '../../../../../packages/contracts/src/identity';
import { FilterBar } from '../../design-system/components/FilterBar';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { Icon } from '../../design-system/icons';
import { formatBeijingTime } from '../../shared/format';
import { toast } from '../../shared/toast';
import { User360Drawer } from './User360Drawer';

interface UserPageResponse {
  items: UserView[];
  total: number;
  page: number;
}

type UserFilter = 'ALL' | 'ADMIN' | 'USER' | 'DISABLED';

export function UsersPage({
  currentUser,
  onGroups,
}: {
  currentUser: UserView;
  onGroups: () => void;
}) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<UserFilter>('ALL');
  const [data, setData] = useState<UserPageResponse>({ items: [], total: 0, page: 1 });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [drawerUserId, setDrawerUserId] = useState<string | null>(null);

  async function load(targetPage = page, targetSearch = searchTerm) {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ page: String(targetPage) });
      if (targetSearch.trim()) qs.set('search', targetSearch.trim());
      setData(await api<UserPageResponse>(`/admin/users?${qs.toString()}`));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(page, searchTerm);
  }, [page, searchTerm]);

  const filteredItems = useMemo(() => {
    return data.items.filter((u) => {
      if (filter === 'ADMIN') return u.platformRole === 'ADMIN';
      if (filter === 'USER') return u.platformRole === 'USER';
      if (filter === 'DISABLED') return u.status === 'DISABLED';
      return true;
    });
  }, [data.items, filter]);

  const drawerUser = useMemo(
    () => data.items.find((u) => u.id === drawerUserId) ?? null,
    [data.items, drawerUserId],
  );

  function mergeUpdated(updated: UserView) {
    setData((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
    }));
  }

  async function patchUser(
    target: UserView,
    patch: { platformRole?: 'USER' | 'ADMIN'; status?: 'ACTIVE' | 'DISABLED' },
  ) {
    setBusyId(target.id);
    setError('');
    try {
      const res = await api<{ message: string }>(`/admin/users/${target.id}`, 'PATCH', patch);
      await load(page, searchTerm);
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
          count={data.total}
          pills={[
            { key: 'ALL', label: '全部', count: data.items.length },
            {
              key: 'ADMIN',
              label: '管理员',
              count: data.items.filter((u) => u.platformRole === 'ADMIN').length,
            },
            {
              key: 'USER',
              label: '普通用户',
              count: data.items.filter((u) => u.platformRole === 'USER').length,
            },
            {
              key: 'DISABLED',
              label: '已停用',
              count: data.items.filter((u) => u.status === 'DISABLED').length,
            },
          ]}
          activePill={filter}
          onPillChange={(k) => setFilter(k as UserFilter)}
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
              <Button
                icon={<Icon name="refresh" size={14} />}
                loading={loading}
                onClick={() => void load(page, searchTerm)}
              >
                刷新
              </Button>
            </Space>
          }
        />

        <Table<UserView>
          rowKey="id"
          loading={loading}
          dataSource={filteredItems}
          pagination={{
            current: page,
            total: data.total,
            pageSize: 20,
            showTotal: (t) => `共 ${t} 位用户`,
            onChange: setPage,
          }}
          columns={[
            {
              title: '用户',
              key: 'username',
              render: (_, row) => (
                <button
                  type="button"
                  className="user-name user-name-trigger"
                  onClick={() => setDrawerUserId(row.id)}
                >
                  <span aria-hidden="true">
                    <Avatar size={32}>{row.username[0]?.toUpperCase() ?? 'U'}</Avatar>
                  </span>
                  <span>
                    <strong>{row.username}</strong>
                    <small>{row.email ?? '未绑定邮箱'}</small>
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
                    <Button type="text" size="small" onClick={() => setDrawerUserId(row.id)}>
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
        onClose={() => setDrawerUserId(null)}
        onUserUpdated={mergeUpdated}
      />
    </PageShell>
  );
}

export default UsersPage;
