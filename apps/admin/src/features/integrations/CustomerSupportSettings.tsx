import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Input, Space, Spin, Switch } from 'antd';
import { api, ApiError, getCsrfToken, messageOf } from '../../../../../packages/client/src';
import {
  CUSTOMER_SUPPORT_DESCRIPTION_MAX_LENGTH,
  CUSTOMER_SUPPORT_IMAGE_MAX_BYTES,
  type CustomerSupportView,
} from '../../../../../packages/contracts/src/customer-support';
import { toast } from '../../shared/toast';

export function CustomerSupportSettings() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<CustomerSupportView>();
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<{ file: File; url: string }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const busy = loading || saving || toggling;

  async function reload() {
    setLoading(true);
    setError('');
    setConflict(false);
    try {
      const current = await api<CustomerSupportView>('/customer-support');
      setValue(current);
      setDescription(current.description);
      setImage(undefined);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  function chooseFile(file?: File) {
    if (!file) return;
    if (file.size > CUSTOMER_SUPPORT_IMAGE_MAX_BYTES) {
      setError('二维码图片不能超过 4 MiB');
      return;
    }
    setError('');
    setImage({ file, url: URL.createObjectURL(file) });
  }

  async function save() {
    if (!value || (!value.revision && !image) || conflict || busy) return;
    setSaving(true);
    setError('');
    try {
      const form = new FormData();
      form.set('revision', String(value.revision));
      form.set('description', description);
      if (image) form.set('file', image.file);
      const response = await fetch('/api/v1/admin/customer-support', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-csrf-token': await getCsrfToken() },
        body: form,
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new ApiError(failure?.message ?? '客服设置保存失败', response.status);
      }
      const next = (await response.json()) as CustomerSupportView;
      setValue(next);
      setDescription(next.description);
      setImage(undefined);
      toast.success('已保存客服设置');
    } catch (cause) {
      setError(messageOf(cause));
      setConflict(cause instanceof ApiError && cause.status === 409);
    } finally {
      setSaving(false);
    }
  }

  async function toggleVisibility(enabled: boolean) {
    if (!value?.revision || conflict || busy) return;
    setToggling(true);
    setError('');
    try {
      const next = await api<CustomerSupportView>('/admin/customer-support/visibility', 'PATCH', {
        revision: value.revision,
        enabled,
      });
      setValue(next);
      toast.success(enabled ? '已显示客服入口' : '已隐藏客服入口');
    } catch (cause) {
      setError(messageOf(cause));
      setConflict(cause instanceof ApiError && cause.status === 409);
    } finally {
      setToggling(false);
    }
  }

  const preview =
    image?.url ?? (value?.revision ? `/api/v1/customer-support/qr/${value.revision}` : '');
  const dirty = Boolean(image) || value?.description !== description.trim();
  return (
    <Card
      title="联系客服"
      extra={
        <Space size={8}>
          <span>显示客服入口</span>
          <Switch
            aria-label="显示客服入口"
            checked={Boolean(value?.revision && value.enabled)}
            loading={toggling}
            disabled={!value?.revision || conflict || busy}
            onChange={(enabled) => void toggleVisibility(enabled)}
          />
        </Space>
      }
    >
      <Space direction="vertical" size={14} className="module-stack">
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              (conflict || !value) && (
                <Button size="small" onClick={() => void reload()} loading={loading}>
                  重新读取设置
                </Button>
              )
            }
          />
        )}
        {loading && !value && <Spin />}
        {value && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <Space direction="vertical" size={14} className="module-stack">
              <p className="settings-note">
                上传二维码并开启后，用户可在控制台顶栏的「返回首页」左侧联系客服。
              </p>
              {preview ? (
                <img
                  src={preview}
                  alt={image ? '待保存的客服二维码' : '当前客服二维码'}
                  style={{ display: 'block', width: 144, height: 144, objectFit: 'contain' }}
                />
              ) : (
                <p className="settings-note">尚未上传二维码</p>
              )}
              <input
                type="file"
                aria-label="客服二维码图片"
                hidden
                ref={fileInput}
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  chooseFile(event.currentTarget.files?.[0]);
                  event.currentTarget.value = '';
                }}
              />
              <Space wrap>
                <Button disabled={busy || conflict} onClick={() => fileInput.current?.click()}>
                  {preview ? '更换二维码' : '上传二维码'}
                </Button>
                {image && (
                  <Button disabled={busy} onClick={() => setImage(undefined)}>
                    取消选图
                  </Button>
                )}
                <span className="settings-note">支持 PNG、JPG、WebP，最大 4 MiB</span>
              </Space>
              <label htmlFor="customer-support-description">说明文字（选填）</label>
              <Input.TextArea
                id="customer-support-description"
                rows={3}
                value={description}
                showCount
                maxLength={CUSTOMER_SUPPORT_DESCRIPTION_MAX_LENGTH}
                disabled={busy || conflict}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="填写后会显示在二维码下方"
              />
              <Button
                htmlType="submit"
                type="primary"
                loading={saving}
                disabled={busy || conflict || !dirty || (!value.revision && !image)}
              >
                保存客服设置
              </Button>
            </Space>
          </form>
        )}
      </Space>
    </Card>
  );
}
