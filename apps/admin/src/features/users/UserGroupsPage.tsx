import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  PromotionGroupMember,
  PromotionList,
  PromotionUserGroup,
} from '../../../../../packages/contracts/src/promotion';
import { PageShell } from '../../design-system/components/PageShell';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';

const path = '/admin/user-groups';

function GroupMembers({
  group,
  onClose,
  onChange,
}: {
  group: PromotionUserGroup;
  onClose: () => void;
  onChange: () => void;
}) {
  const [form] = Form.useForm<{ username: string }>();
  const [list, setList] = useState<PromotionList<PromotionGroupMember>>({ items: [], total: 0 });
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = path + '/' + group.id + '/members';

  useEffect(() => {
    let active = true;
    void api<PromotionList<PromotionGroupMember>>(
      endpoint + '?' + new URLSearchParams({ page: String(page), search }),
    )
      .then((result) => {
        if (active) setList(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [endpoint, page, refresh, search]);

  async function change(username: string, member: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(endpoint, 'PATCH', { username, member });
      if (member) form.resetFields();
      else if (list.items.length === 1 && page > 1) setPage(page - 1);
      setRefresh((value) => value + 1);
      setLoading(true);
      onChange();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkDrawer title={group.name + ' · 成员'} width={560} open onClose={onClose} busy={busy}>
      <Space direction="vertical" size="middle" style={{ display: 'flex' }}>
        {error && <Alert type="error" showIcon message={error} />}
        <Form
          form={form}
          layout="vertical"
          onFinish={({ username }) => void change(username, true)}
        >
          <Form.Item
            label="添加成员"
            name="username"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input placeholder="输入完整用户名" maxLength={32} disabled={busy} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>
            加入用户组
          </Button>
        </Form>
        <Input.Search
          aria-label="搜索组内成员"
          placeholder="搜索组内成员"
          allowClear
          onSearch={(value) => {
            const next = value.trim();
            if (next === search && page === 1) return;
            setError('');
            setLoading(true);
            setPage(1);
            setSearch(next);
          }}
        />
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={list.items}
          pagination={{
            current: page,
            pageSize: 20,
            total: list.total,
            showSizeChanger: false,
            onChange: (next) => {
              setError('');
              setLoading(true);
              setPage(next);
            },
          }}
          columns={[
            { title: '用户名', dataIndex: 'username' },
            {
              title: '操作',
              render: (_, row) => (
                <Button
                  type="link"
                  disabled={busy}
                  onClick={() => void change(row.username, false)}
                >
                  移出用户组
                </Button>
              ),
            },
          ]}
        />
      </Space>
    </WorkDrawer>
  );
}

export default function UserGroupsPage({ onBack }: { onBack: () => void }) {
  const [form] = Form.useForm<{ name: string }>();
  const [groups, setGroups] = useState<PromotionUserGroup[]>([]);
  const [selected, setSelected] = useState<PromotionUserGroup>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reload = () => setRefresh((value) => value + 1);

  useEffect(() => {
    let active = true;
    void api<PromotionUserGroup[]>(path)
      .then((result) => {
        if (active) setGroups(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(messageOf(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  async function create(values: { name: string }) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api(path, 'POST', values);
      form.resetFields();
      reload();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell
      title="用户组"
      description="管理推广商城商品的可见用户组。"
      actions={<Button onClick={onBack}>返回用户管理</Button>}
    >
      <Card>
        {error && <Alert type="error" showIcon message={error} />}
        <Form form={form} layout="vertical" onFinish={(values) => void create(values)}>
          <Form.Item
            name="name"
            label="新用户组名称"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input maxLength={60} style={{ maxWidth: 320 }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>
            创建用户组
          </Button>
        </Form>
      </Card>
      <Table
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={groups}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        columns={[
          { title: '用户组', dataIndex: 'name' },
          { title: '成员数', dataIndex: 'memberCount' },
          {
            title: '操作',
            render: (_, row) => (
              <Button type="link" onClick={() => setSelected(row)}>
                管理成员
              </Button>
            ),
          },
        ]}
      />
      {selected && (
        <GroupMembers
          key={selected.id}
          group={selected}
          onClose={() => setSelected(undefined)}
          onChange={reload}
        />
      )}
    </PageShell>
  );
}
