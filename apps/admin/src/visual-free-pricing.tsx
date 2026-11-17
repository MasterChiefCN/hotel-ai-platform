import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import type { VisualFreePricing } from '../../../packages/contracts/src/visual-factory';

export default function FreeCreationPricing() {
  const [current, setCurrent] = useState<VisualFreePricing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form] = Form.useForm<{ creditsPerImage: string }>();
  async function load() {
    setError('');
    try {
      const value = await api<VisualFreePricing>('/admin/visual-factory/templates/free-price');
      setCurrent(value);
      form.setFieldsValue({ creditsPerImage: value.creditsPerImage ?? '' });
    } catch (e) {
      setError(messageOf(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save() {
    if (busy || !current) return;
    let values: { creditsPerImage: string };
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const value = await api<VisualFreePricing>(
        '/admin/visual-factory/templates/free-price',
        'PATCH',
        {
          revision: current.revision,
          creditsPerImage: values.creditsPerImage,
        },
      );
      setCurrent(value);
      form.setFieldsValue({ creditsPerImage: value.creditsPerImage ?? '' });
      setNotice('自由创作价格已保存，对新任务生效');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="自由创作 · 价格设置">
      <p className="settings-note">
        所有用户自建卡片共用此单价。保存后对新任务生效，已有任务保留原价。
      </p>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Form form={form} layout="vertical" disabled={busy} onFinish={() => void save()}>
        <Form.Item
          name="creditsPerImage"
          label="自由创作单张价格"
          style={{ maxWidth: 360 }}
          extra="可设为0，最多两位小数。仅用于视图工厂自由创作。"
          rules={[
            { required: true },
            {
              pattern: /^(0|[1-9][0-9]{0,16})(\.[0-9]{1,2})?$/,
              message: '请输入非负积分，最多两位小数',
            },
          ]}
        >
          <Input inputMode="decimal" suffix="积分 / 张" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} disabled={!current}>
          保存自由创作价格
        </Button>
        <Button style={{ marginLeft: 12 }} disabled={busy} onClick={() => void load()}>
          刷新价格
        </Button>
      </Form>
    </Card>
  );
}
