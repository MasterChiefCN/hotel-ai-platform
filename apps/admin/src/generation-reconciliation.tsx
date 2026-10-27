import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Select, Table, Tag } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type {
  GenerationReconciliationItem,
  GenerationReconciliationPage,
} from '../../../packages/contracts/src/generation';
import { Icon } from './ui';

type Proof = {
  actualCredits: string;
  reason: string;
  outcome: 'succeeded' | 'failed';
};

export default function GenerationReconciliation() {
  const [data, setData] = useState<GenerationReconciliationPage>();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [notice, setNotice] = useState('');
  const [target, setTarget] = useState<GenerationReconciliationItem>();
  const [proof] = Form.useForm<Proof>();
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    void api<GenerationReconciliationPage>(`/admin/generations/reconciliation?page=${page}`)
      .then((next) => {
        if (!current) return;
        const last = Math.max(1, Math.ceil(next.total / 20));
        if (page > last) setPage(last);
        else setData(next);
      })
      .catch((e) => {
        if (current) setError(messageOf(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, revision]);
  async function reconcile(values: Proof) {
    if (!target || lock.current) return;
    lock.current = true;
    setSaving(true);
    setSubmitError('');
    try {
      await api(`/admin/generations/${target.id}/reconcile`, 'POST', values);
      if (!alive.current) return;
      setTarget(undefined);
      proof.resetFields();
      setNotice('核对结果已保存。');
      setRevision((value) => value + 1);
    } catch (e) {
      if (alive.current) setSubmitError(messageOf(e));
    } finally {
      lock.current = false;
      if (alive.current) setSaving(false);
    }
  }
  return (
    <section className="generation-reconciliation" aria-label="超时核对">
      <Alert
        type="warning"
        showIcon
        message="先向上游核对实际消费，再登记结果。"
        description="此操作不会重新调用模型。确认无消费才能填写 0；旧请求沿用原冻结结算规则。"
      />
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Card>
        <div className="generation-reconciliation-toolbar">
          <h2>待核对请求</h2>
          <Button
            icon={<Icon name="refresh" size={16} />}
            loading={loading}
            disabled={loading || saving}
            onClick={() => {
              setNotice('');
              setRevision((value) => value + 1);
            }}
          >
            刷新待核对请求
          </Button>
        </div>
        <Table<GenerationReconciliationItem>
          rowKey="id"
          loading={loading}
          dataSource={data?.items ?? []}
          scroll={{ x: 1060 }}
          locale={{ emptyText: error ? '请求加载失败，请刷新重试' : '暂无待核对请求' }}
          pagination={{
            current: page,
            total: data?.total ?? 0,
            pageSize: 20,
            showSizeChanger: false,
            disabled: loading || saving,
            onChange: setPage,
          }}
          columns={[
            { title: '用户', dataIndex: 'username' },
            { title: '模型', dataIndex: 'modelName' },
            {
              title: '请求 / 上游编号',
              render: (_, item) => (
                <>
                  <div>{item.id}</div>
                  <small>{item.upstreamRequestId ?? '未取得上游编号'}</small>
                </>
              ),
            },
            {
              title: '提交时间（北京时间）',
              render: (_, item) =>
                new Date(item.createdAt).toLocaleString('zh-CN', {
                  timeZone: 'Asia/Shanghai',
                  hour12: false,
                }),
            },
            {
              title: '积分结算',
              render: (_, item) =>
                item.billingMode === 'RESERVED' ? `旧冻结 ${item.reserved} 积分` : '按核实用量扣费',
            },
            {
              title: '原因',
              dataIndex: 'errorCode',
              render: (code: string | null) => <Tag>{code ?? '等待核对'}</Tag>,
            },
            {
              title: '操作',
              render: (_, item) => (
                <Button
                  disabled={loading || saving}
                  onClick={() => {
                    proof.resetFields();
                    setSubmitError('');
                    setNotice('');
                    setTarget(item);
                  }}
                >
                  登记核对结果
                </Button>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title="登记核对结果"
        open={Boolean(target)}
        footer={null}
        destroyOnHidden
        closable={!saving}
        maskClosable={!saving}
        keyboard={!saving}
        onCancel={() => {
          if (!lock.current) setTarget(undefined);
        }}
      >
        {submitError && <Alert type="error" showIcon message={submitError} />}
        <p className="generation-reconciliation-request">请求 {target?.id}</p>
        <p>
          {target?.billingMode === 'RESERVED'
            ? `原冻结 ${target.reserved} 积分，核实消费不得超过原冻结金额。`
            : '填写上游已核实的实际消费积分，余额不足时扣完当前可用积分。'}
          0 仅用于已确认无消费。
        </p>
        <Form
          form={proof}
          layout="vertical"
          disabled={saving}
          onFinish={reconcile}
          initialValues={{ outcome: 'failed' }}
        >
          <Form.Item label="核实后的生成结果" name="outcome" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'failed', label: '生成失败或结果不可用' },
                { value: 'succeeded', label: '已核实生成完成且结果可用' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="已核实消费积分"
            name="actualCredits"
            rules={[{ required: true, pattern: /^(0|[1-9][0-9]{0,18})$/ }]}
          >
            <Input inputMode="numeric" />
          </Form.Item>
          <Form.Item
            label="核对依据和备注"
            name="reason"
            rules={[{ required: true, whitespace: true, min: 5, max: 500 }]}
          >
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>
            保存核对结果
          </Button>
        </Form>
      </Modal>
    </section>
  );
}
