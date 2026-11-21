import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Radio, Select, Spin } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import {
  mailTemplateOptions,
  type MailPreview,
  type MailTemplate,
} from '../../../../../packages/contracts/src/mail';

export function MailPreviewDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const [template, setTemplate] = useState<MailTemplate>('REGISTER_CODE');
  const [mobile, setMobile] = useState(false);
  const [preview, setPreview] = useState<MailPreview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError('');
    api<MailPreview>(`/admin/smtp/preview?template=${template}`)
      .then(setPreview)
      .catch((e) => setError(messageOf(e)))
      .finally(() => setLoading(false));
  }, [open, template]);

  return (
    <Modal
      title="邮件模板预览"
      open={open}
      width={760}
      className="mail-preview-modal"
      onCancel={onClose}
      footer={
        <Button type="primary" onClick={onClose}>
          关闭预览
        </Button>
      }
      destroyOnHidden
    >
      <p className="settings-note">以下内容为示例数据，用于预览邮件真实排版，不触发邮件投递。</p>

      <div className="mail-preview-toolbar">
        <div className="mail-template-field">
          <label htmlFor="mail-preview-template">邮件类型</label>
          <Select
            id="mail-preview-template"
            value={template}
            style={{ width: 220 }}
            options={[...mailTemplateOptions]}
            onChange={(val) => setTemplate(val)}
          />
        </div>
        <Radio.Group
          optionType="button"
          value={mobile ? 'mobile' : 'desktop'}
          onChange={(e) => setMobile(e.target.value === 'mobile')}
        >
          <Radio.Button value="desktop">电脑</Radio.Button>
          <Radio.Button value="mobile">手机</Radio.Button>
        </Radio.Group>
      </div>

      {error && <Alert type="error" showIcon message={error} />}

      {loading ? (
        <div className="mail-preview-loading">
          <Spin />
        </div>
      ) : preview ? (
        <div className="mail-preview-stage">
          <div className="mail-preview-subject">主题：{preview.subject}</div>
          <iframe
            title="邮件正文预览"
            sandbox=""
            srcDoc={preview.html}
            className={mobile ? 'mail-preview-frame mail-preview-mobile' : 'mail-preview-frame'}
          />
        </div>
      ) : null}
    </Modal>
  );
}
