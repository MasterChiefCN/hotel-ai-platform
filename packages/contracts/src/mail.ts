export const mailTemplateOptions = [
  { value: 'REGISTER_CODE', label: '注册邮箱验证' },
  { value: 'BIND_CODE', label: '绑定邮箱验证' },
  { value: 'WECHAT_REGISTER_CODE', label: '微信注册邮箱验证' },
  { value: 'RESET_PASSWORD_CODE', label: '找回密码验证码' },
  { value: 'PASSWORD_RESET', label: '密码重置成功' },
  { value: 'WECHAT_LINKED', label: '微信关联成功' },
  { value: 'SMTP_TEST', label: 'SMTP 测试邮件' },
] as const;

export type MailTemplate = (typeof mailTemplateOptions)[number]['value'];
export interface MailPreview {
  subject: string;
  text: string;
  html: string;
}
