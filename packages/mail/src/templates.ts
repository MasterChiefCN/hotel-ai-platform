import { z } from 'zod';
import type { MailPreview, MailTemplate } from '../../contracts/src/mail';
import { mailLogoBase64, mailLogoCid } from './brand';

const codeFields = { code: z.string().regex(/^\d{6}$/) };
const eventFields = { occurredAt: z.iso.datetime() };
export const platformMailSchema = z.discriminatedUnion('template', [
  z.object({ template: z.literal('REGISTER_CODE'), ...codeFields }).strict(),
  z.object({ template: z.literal('BIND_CODE'), ...codeFields }).strict(),
  z.object({ template: z.literal('WECHAT_REGISTER_CODE'), ...codeFields }).strict(),
  z.object({ template: z.literal('RESET_PASSWORD_CODE'), ...codeFields }).strict(),
  z.object({ template: z.literal('PASSWORD_RESET'), ...eventFields }).strict(),
  z.object({ template: z.literal('WECHAT_LINKED'), ...eventFields }).strict(),
  z.object({ template: z.literal('SMTP_TEST') }).strict(),
]);
export type PlatformMail = z.infer<typeof platformMailSchema>;

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

// 只从已配置的入口构造固定站内路径，不接受调用方提供按钮 URL。
function platformUrl(origin: string, path: '/' | '/login') {
  const url = new URL(origin);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('MAIL_ORIGIN_INVALID');
  return new URL(path, url.origin).href;
}

const copy = {
  REGISTER_CODE: {
    subject: '智宿AI · 验证注册邮箱',
    category: '邮箱验证',
    title: '验证你的注册邮箱',
    description: '你正在注册智宿AI账号。请在页面中输入以下验证码，完成邮箱验证。',
  },
  BIND_CODE: {
    subject: '智宿AI · 验证绑定邮箱',
    category: '邮箱验证',
    title: '验证你的邮箱',
    description: '你正在为智宿AI账号绑定邮箱。请在页面中输入以下验证码，完成验证。',
  },
  WECHAT_REGISTER_CODE: {
    subject: '智宿AI · 验证注册邮箱',
    category: '邮箱验证',
    title: '验证你的注册邮箱',
    description: '你正在通过微信注册并关联智宿AI账号。请在页面中输入以下验证码，完成邮箱验证。',
  },
  RESET_PASSWORD_CODE: {
    subject: '智宿AI · 找回密码验证码',
    category: '找回密码',
    title: '重置你的密码',
    description: '我们收到了重置密码的请求。请返回页面，输入以下找回密码验证码继续。',
  },
  PASSWORD_RESET: {
    subject: '智宿AI · 密码已重置',
    category: '账号安全',
    title: '你的密码已重置',
    description: '你的智宿AI账号密码已重置，所有设备已退出登录。请使用新密码重新登录。',
  },
  WECHAT_LINKED: {
    subject: '智宿AI · 微信关联成功',
    category: '账号安全',
    title: '微信关联成功',
    description: '你的智宿AI账号已关联微信，可使用微信登录。',
  },
  SMTP_TEST: {
    subject: '智宿AI · 邮件发送测试',
    category: 'SMTP 测试',
    title: '邮件发送测试',
    description: '这是一封智宿AI SMTP 配置测试邮件。收到此邮件表示 SMTP 服务器已接受投递。',
  },
} satisfies Record<
  MailTemplate,
  { subject: string; category: string; title: string; description: string }
>;

export function renderPlatformMail(
  input: PlatformMail,
  origin: string,
  preview = false,
): MailPreview {
  const mail = platformMailSchema.parse(input);
  const content = copy[mail.template];
  const home = platformUrl(origin, '/');
  const login = platformUrl(origin, '/login');
  const isCode = 'code' in mail;
  const isEvent = 'occurredAt' in mail;
  const time = isEvent
    ? new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(mail.occurredAt))
    : '';
  const notice = isCode
    ? mail.template === 'RESET_PASSWORD_CODE'
      ? '此验证码仅用于重置密码，请勿告知他人。'
      : '请勿将验证码告知他人。'
    : mail.template === 'WECHAT_LINKED'
      ? '若非本人操作，请立即修改平台密码并联系管理员。'
      : mail.template === 'PASSWORD_RESET'
        ? '若非本人操作，请立即联系平台管理员。'
        : '此邮件仅用于测试邮件配置，无需回复或进行账号操作。';
  const footer = '此邮件由系统自动发送，请勿直接回复。';
  const codeDetails = '10 分钟内有效，最多尝试 5 次。';
  const result = mail.template === 'PASSWORD_RESET' ? '密码重置成功' : '微信关联成功';
  const action = mail.template === 'PASSWORD_RESET' ? '重新登录' : '前往登录';
  const p = (text: string, muted = false) =>
    `<p style="margin:0 0 24px;color:${muted ? '#727272' : '#303030'};font-size:16px;line-height:1.75;">${escapeHtml(text)}</p>`;
  const main = isCode
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" bgcolor="#F3F3F0" style="padding:24px 8px;border-radius:10px;font-family:Consolas,Menlo,monospace;font-size:38px;font-weight:700;letter-spacing:6px;color:#171717;">${escapeHtml(mail.code)}</td></tr><tr><td align="center" style="padding:12px 0 28px;color:#727272;font-size:14px;line-height:1.7;">10 分钟内有效 · 最多尝试 5 次</td></tr></table>`
    : isEvent
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#F3F3F0" style="border-radius:10px;margin-bottom:24px;"><tr><td style="padding:20px 24px 8px;font-size:14px;color:#727272;">操作结果</td><td style="padding:20px 24px 8px 0;font-size:15px;">${escapeHtml(result)}</td></tr><tr><td style="padding:0 24px 20px;font-size:14px;color:#727272;white-space:nowrap;">操作时间</td><td style="padding:0 24px 20px 0;font-size:14px;line-height:1.7;">${escapeHtml(time)}<br><span style="color:#727272;">北京时间</span></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:24px;"><tr><td align="center" bgcolor="#171717" style="border-radius:8px;"><a href="${escapeHtml(login)}" style="display:block;padding:16px 20px;color:#FFFFFF;font-size:16px;font-weight:600;text-decoration:none;">${action}</a></td></tr></table>`
      : '';
  const logo = preview ? `data:image/png;base64,${mailLogoBase64}` : `cid:${mailLogoCid}`;
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(content.subject)}</title>
<style>${preview ? 'a{pointer-events:none}' : ''}@media only screen and (max-width:620px){.mail-outer{padding:16px 8px!important}.mail-content{padding:28px 24px!important}.mail-title{font-size:26px!important}}</style></head>
<body style="margin:0;padding:0;background-color:#FAFAF8;color:#171717;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(content.description)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#FAFAF8"><tr><td class="mail-outer" align="center" style="padding:40px 16px;">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#FFFFFF" style="max-width:600px;border:1px solid #E7E7E4;border-radius:12px;"><tr><td class="mail-content" style="padding:40px;">
<table role="presentation" cellspacing="0" cellpadding="0" style="margin-bottom:26px;"><tr><td style="padding-right:12px;"><img src="${logo}" width="32" height="38" alt="" style="display:block;border:0;"></td><td style="font-size:26px;font-weight:700;white-space:nowrap;color:#171717;">智宿AI</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="border-top:1px solid #E7E7E4;padding-top:28px;">
<p style="margin:0 0 12px;color:#2563EB;font-size:14px;line-height:1.6;">${escapeHtml(content.category)}</p>
<h1 class="mail-title" style="margin:0 0 18px;font-size:28px;line-height:1.4;color:#171717;">${escapeHtml(content.title)}</h1>
${p(content.description)}${main}${p(notice)}
</td></tr><tr><td style="border-top:1px solid #E7E7E4;padding-top:24px;">
${isCode ? p('如果这不是你的操作，请忽略此邮件。', true) : ''}
<p style="margin:0 0 6px;color:#727272;font-size:14px;line-height:1.7;">智宿AI</p>
<p style="margin:0 0 16px;color:#727272;font-size:12px;line-height:1.7;">${footer}</p>
<a href="${escapeHtml(home)}" style="font-size:14px;line-height:1.7;color:#2563EB;text-decoration:none;">访问智宿AI</a>
</td></tr></table></td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  const text = [
    '智宿AI',
    content.title,
    content.description,
    ...(isCode ? [`验证码：${mail.code}`, codeDetails] : []),
    ...(isEvent
      ? [`操作结果：${result}`, `操作时间：${time}（北京时间）`, `${action}：${login}`]
      : []),
    notice,
    ...(isCode ? ['如果这不是你的操作，请忽略此邮件。'] : []),
    footer,
    `访问智宿AI：${home}`,
  ].join('\n\n');
  return { subject: content.subject, text, html };
}

export function previewMail(template: MailTemplate, origin: string): MailPreview {
  const example = { code: '123456', occurredAt: '2026-10-26T02:30:00.000Z' };
  const mail: PlatformMail =
    template === 'SMTP_TEST'
      ? { template }
      : template === 'PASSWORD_RESET' || template === 'WECHAT_LINKED'
        ? { template, occurredAt: example.occurredAt }
        : { template, code: example.code };
  return renderPlatformMail(mail, origin, true);
}
