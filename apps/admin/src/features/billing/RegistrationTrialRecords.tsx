import { useEffect, useState } from 'react';
import { Alert, Table } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  AdminRegistrationTrialView,
  BillingPageResult,
} from '../../../../../packages/contracts/src/billing';
import { formatBeijingTime } from '../../shared/format';

export function RegistrationTrialRecords() {
  const [page, setPage] = useState(1);
  const [records, setRecords] = useState<BillingPageResult<AdminRegistrationTrialView>>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api<BillingPageResult<AdminRegistrationTrialView>>(
      `/admin/billing/registration-trial/records?page=${page}&pageSize=20`,
    )
      .then((result) => {
        if (!active) return;
        setRecords(result);
        setError('');
      })
      .catch((cause) => {
        if (active) setError(messageOf(cause));
      });
    return () => {
      active = false;
    };
  }, [page]);

  return (
    <>
      {error && <Alert type="error" showIcon message={error} />}
      <Table<AdminRegistrationTrialView>
        rowKey="userId"
        dataSource={records?.items}
        loading={!error && records?.page !== page}
        scroll={{ x: 680 }}
        pagination={{
          current: page,
          pageSize: 20,
          total: records?.total ?? 0,
          showSizeChanger: false,
          onChange: setPage,
        }}
        locale={{ emptyText: '暂无注册赠送记录' }}
        columns={[
          { title: '用户', dataIndex: 'username' },
          {
            title: '套餐版本',
            key: 'plan',
            render: (_, row) => `${row.planName} · V${row.version}`,
          },
          { title: '赠送积分', dataIndex: 'periodCredits' },
          {
            title: '发放时间',
            dataIndex: 'grantedAt',
            render: (value: string) => formatBeijingTime(value),
          },
          {
            title: '到期时间',
            dataIndex: 'expiresAt',
            render: (value: string) => formatBeijingTime(value),
          },
        ]}
      />
    </>
  );
}
