import { useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Space, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  SUPPLIER_PAGE_SIZE,
  type AdminSupplierDetail,
  type AdminSupplierListItem,
  type SupplierPage,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { PageShell } from '../../design-system/components/PageShell';
import { StatusBadge } from '../../design-system/components/StatusBadge';
import { toast } from '../../shared/toast';
import { SupplierEditor } from './SupplierEditor';
import './styles.css';

const root = '/admin/hotel-suppliers';
type Status = 'all' | 'published' | 'hidden';

export default function HotelSuppliersPage() {
  const [result, setResult] = useState<SupplierPage<AdminSupplierListItem>>({
    items: [],
    total: 0,
  });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Status>('all');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<AdminSupplierDetail | 'new'>();
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      ...(query && { q: query }),
      ...(filter !== 'all' && { status: filter }),
    });
    api<SupplierPage<AdminSupplierListItem>>(`${root}?${params}`)
      .then((value) => {
        if (!active) return;
        if (!value.items.length && page > 1) {
          setPage(Math.max(1, Math.ceil(value.total / SUPPLIER_PAGE_SIZE)));
        }
        setResult(value);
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
  }, [query, filter, page, revision]);

  function reload() {
    setLoading(true);
    setError('');
    setRevision((value) => value + 1);
  }

  async function edit(id: string) {
    setError('');
    setBusyId(id);
    try {
      setEditing(await api<AdminSupplierDetail>(`${root}/${id}`));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusyId('');
    }
  }

  async function changeVisibility(supplier: AdminSupplierListItem) {
    setError('');
    setBusyId(supplier.id);
    try {
      const published = !supplier.published;
      await api(`${root}/${supplier.id}/visibility`, 'PATCH', {
        revision: supplier.revision,
        published,
      });
      toast.success(published ? '供应商已上架' : '供应商已下架');
      reload();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusyId('');
    }
  }

  return (
    <PageShell
      title="酒店用品供应商"
      description="维护供应商和商品。上架后，已分类的商品会在用户端「酒店供应链」展示。"
      actions={
        <Button type="primary" disabled={Boolean(busyId)} onClick={() => setEditing('new')}>
          新增供应商
        </Button>
      }
    >
      <Card>
        <div className="supplier-admin-toolbar">
          <Input.Search
            aria-label="搜索供应商"
            placeholder="搜索公司、品类或产品"
            allowClear
            maxLength={120}
            onSearch={(value) => {
              setQuery(value.trim());
              setPage(1);
              reload();
            }}
          />
          <Select<Status>
            aria-label="展示状态"
            value={filter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'published', label: '已上架' },
              { value: 'hidden', label: '未上架' },
            ]}
            onChange={(value) => {
              setFilter(value);
              setPage(1);
              reload();
            }}
          />
          <Button onClick={reload}>刷新</Button>
        </div>
        {error && <Alert type="error" message={error} showIcon />}
        <Table<AdminSupplierListItem>
          rowKey="id"
          loading={loading}
          dataSource={result.items}
          scroll={{ x: 650 }}
          pagination={{
            current: page,
            total: result.total,
            pageSize: SUPPLIER_PAGE_SIZE,
            showSizeChanger: false,
            onChange: (nextPage) => {
              setLoading(true);
              setError('');
              setPage(nextPage);
            },
          }}
          columns={[
            { title: '公司／品牌', dataIndex: 'name' },
            { title: '主营品类', render: (_, supplier) => supplier.categories.join('、') },
            { title: '产品数', width: 85, render: (_, supplier) => supplier.productCount },
            {
              title: '前台展示',
              width: 100,
              render: (_, supplier) => (
                <StatusBadge tone={supplier.published ? 'success' : 'neutral'}>
                  {supplier.published ? '已上架' : '未上架'}
                </StatusBadge>
              ),
            },
            {
              title: '操作',
              width: 176,
              render: (_, supplier) => (
                <Space>
                  <Button
                    size="small"
                    disabled={Boolean(busyId) || loading}
                    onClick={() => void edit(supplier.id)}
                  >
                    编辑
                  </Button>
                  <Button
                    size="small"
                    disabled={Boolean(busyId) || loading}
                    danger={supplier.published}
                    onClick={() => void changeVisibility(supplier)}
                  >
                    {supplier.published ? '下架隐藏' : '上架展示'}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      {editing && (
        <SupplierEditor
          supplier={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={(published) => {
            toast.success(published ? '已保存，前台展示中' : '已保存，仅后台可见');
            setEditing(undefined);
            reload();
          }}
        />
      )}
    </PageShell>
  );
}
