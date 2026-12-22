import type { PrismaClient } from '@prisma/client';
import nodemailer from 'nodemailer';
import type { Environment } from '../../config/src';
import { decryptSecret } from '../../security/src';
import { recordAuthActivity } from '../../security/src/auth-activity';
import { renderPlatformMail, type PlatformMail } from './templates';
import { mailLogoBase64, mailLogoCid } from './brand';

export async function sendPlatformMail(
  db: PrismaClient,
  env: Environment,
  to: string,
  message: PlatformMail | { subject: string; text: string },
  allowDisabled = false,
) {
  const purpose = 'template' in message ? message.template : 'SMTP_TEST';
  try {
    await deliverMail(db, env, to, message, allowDisabled);
  } catch (error) {
    const reason =
      error instanceof Error && ['MAIL_UNAVAILABLE', 'MAIL_REJECTED'].includes(error.message)
        ? error.message
        : 'MAIL_DELIVERY_FAILED';
    await recordAuthActivity(db, 'EMAIL', purpose, to, 'FAILED', reason);
    throw error;
  }
  await recordAuthActivity(db, 'EMAIL', purpose, to, 'ACCEPTED');
}

async function deliverMail(
  db: PrismaClient,
  env: Environment,
  to: string,
  message: PlatformMail | { subject: string; text: string },
  allowDisabled = false,
) {
  const content = 'template' in message ? renderPlatformMail(message, env.WEB_ORIGIN) : message;
  const config = await db.smtpSettings.findUnique({ where: { id: 'default' } });
  if (!config || (!config.enabled && !allowDisabled)) throw new Error('MAIL_UNAVAILABLE');
  const password = config.encryptedPassword
    ? decryptSecret(config.encryptedPassword, env.CHANNEL_ENCRYPTION_KEY, 'smtp-password')
    : '';
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'TLS',
    requireTLS: config.security === 'STARTTLS',
    ignoreTLS: config.security === 'NONE',
    auth: config.username ? { user: config.username, pass: password } : undefined,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
  try {
    const result = await transport.sendMail({
      from: { name: config.fromName, address: config.fromEmail },
      to,
      ...content,
      ...('html' in content
        ? {
            attachments: [
              {
                filename: 'zhisu-logo.png',
                content: Buffer.from(mailLogoBase64, 'base64'),
                contentType: 'image/png',
                cid: mailLogoCid,
                contentDisposition: 'inline',
              },
            ],
          }
        : {}),
    });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('MAIL_REJECTED');
  } finally {
    transport.close();
  }
}
