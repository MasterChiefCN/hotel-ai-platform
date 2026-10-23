import { useEffect, useState } from 'react';
import { Alert, Input, Space, Table } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
interface Entry {
  id: string;
  name: string;
  _count: { memberships: number; hotels: number };
  memberships: { user: { username: string } }[];
}
export default function Workspaces() {
  const [data, setData] = useState<{ items: Entry[]; total: number }>({ items: [], total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    api<typeof data>(`/admin/workspaces?page=${page}&search=${encodeURIComponent(search)}`)
      .then((v) => {
        if (!cancelled) setData(v);
      })
      .catch((e) => {
        if (!cancelled) setError(messageOf(e));
      });
    return () => {
      cancelled = true;
    };
  }, [page, search]);
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {error && <Alert type="error" message={error} />}
      <Alert
        type="info"
        message="平台后台展示组织概览"
        description="工作空间是酒店组织的数据与计费边界。平台角色不自动获得酒店业务数据的读写权限。"
      />
      <Input.Search
        aria-label="搜索工作空间"
        placeholder="搜索工作空间名称"
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
        }}
      />
      <Table
        rowKey="id"
        dataSource={data.items}
        pagination={{
          current: page,
          total: data.total,
          pageSize: 20,
          showSizeChanger: false,
          onChange: setPage,
        }}
        columns={[
          { title: '工作空间', dataIndex: 'name' },
          {
            title: '所有者',
            render: (_: unknown, row: Entry) => row.memberships[0]?.user.username ?? '—',
          },
          { title: '成员数', render: (_: unknown, row: Entry) => row._count.memberships },
          { title: '酒店数', render: (_: unknown, row: Entry) => row._count.hotels },
        ]}
      />
    </Space>
  );
}
