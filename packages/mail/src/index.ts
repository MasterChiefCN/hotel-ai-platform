import type { PrismaClient } from '@prisma/client';
import nodemailer from 'nodemailer';
import type { Environment } from '../../config/src';
import { decryptSecret } from '../../security/src';

export async function sendPlatformMail(
  db: PrismaClient,
  env: Environment,
  to: string,
  subject: string,
  text: string,
  allowDisabled = false,
) {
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
      subject,
      text,
    });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('MAIL_REJECTED');
  } finally {
    transport.close();
  }
}
