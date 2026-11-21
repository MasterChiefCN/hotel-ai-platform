import { useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Space } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type { VisualFreePricing } from '../../../../../packages/contracts/src/visual-factory';
import { toast } from '../../shared/toast';

export function FreeCreationPricing() {
  const [pricing, setPricing] = useState<VisualFreePricing>();
  const [value, setValue] = useState('6.00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    try {
      const data = await api<VisualFreePricing>('/admin/visual-factory/templates/free-price');
      setPricing(data);
      setValue(data.creditsPerImage ?? '6.00');
    } catch (e) {
      setError(messageOf(e));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save() {
    if (!pricing) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<VisualFreePricing>(
        '/admin/visual-factory/templates/free-price',
        'PATCH',
        {
          revision: pricing.revision,
          creditsPerImage: value.trim(),
        },
      );
      setPricing(updated);
      setValue(updated.creditsPerImage ?? value.trim());
      toast.success('自由创作价格已保存，对新任务生效');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card size="small" title="自由创作 · 价格设置">
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 10 }} />}
      <Space wrap align="center" style={{ justifyContent: 'space-between', width: '100%' }}>
        <span className="settings-note">
          用户创建自定义卡片或在“自由创作”场景提交生图时，按此单价结算（固定每次按实际出图计费）。
        </span>
        <Space size={8}>
          <Input
            aria-label="自由创作单张价格"
            style={{ width: 120 }}
            value={value}
            disabled={busy || !pricing}
            onChange={(e) => setValue(e.target.value)}
          />
          <span>积分 / 张</span>
          <Button
            size="small"
            type="primary"
            loading={busy}
            disabled={busy || !pricing}
            onClick={() => void save()}
          >
            保存自由创作价格
          </Button>
        </Space>
      </Space>
    </Card>
  );
}
