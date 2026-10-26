import { useEffect, useState } from 'react';
import { Alert, Modal, Radio, Select, Spin } from 'antd';
import { api, messageOf } from '../../../packages/client/src';
import {
  mailTemplateOptions,
  type MailPreview,
  type MailTemplate,
} from '../../../packages/contracts/src/mail';

export default function MailPreviewDialog({ onClose }: { onClose(): void }) {
  const [template, setTemplate] = useState<MailTemplate>('REGISTER_CODE');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [preview, setPreview] = useState<MailPreview>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setError('');
    api<MailPreview>(`/admin/smtp/preview?template=${template}`)
      .then((value) => {
        if (active) setPreview(value);
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [template]);
  return (
    <Modal
      className="mail-preview-modal"
      title="邮件模板预览"
      open
      onCancel={onClose}
      footer={null}
      width={1040}
      centered
    >
      <p className="settings-note">
        以下内容为示例，预览不会发送邮件。实际邮件同时提供 HTML 和纯文本版本。
      </p>
      <div className="mail-preview-toolbar">
        <div className="mail-template-field">
          <label htmlFor="mail-preview-template">邮件类型</label>
          <Select
            id="mail-preview-template"
            aria-label="邮件类型"
            value={template}
            onChange={setTemplate}
            options={[...mailTemplateOptions]}
          />
        </div>
        <Radio.Group
          aria-label="预览尺寸"
          value={device}
          onChange={(event) => setDevice(event.target.value)}
          optionType="button"
          options={[
            { label: '桌面', value: 'desktop' },
            { label: '手机', value: 'mobile' },
          ]}
        />
      </div>
      {error ? (
        <Alert type="error" showIcon message={error} />
      ) : preview ? (
        <>
          <p className="mail-preview-subject">邮件主题：{preview.subject}</p>
          <div className="mail-preview-stage">
            <iframe
              title="邮件正文预览"
              sandbox=""
              referrerPolicy="no-referrer"
              tabIndex={-1}
              className={`mail-preview-frame mail-preview-${device}`}
              srcDoc={preview.html}
            />
          </div>
        </>
      ) : (
        <div className="mail-preview-loading" role="status" aria-label="正在加载邮件预览">
          <Spin />
        </div>
      )}
    </Modal>
  );
}
