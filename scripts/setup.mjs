import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
if (!existsSync('.env')) {
  const template = readFileSync('.env.example', 'utf8');
  writeFileSync(
    '.env',
    template
      .replace(
        'CHANNEL_ENCRYPTION_KEY=\n',
        `CHANNEL_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}\n`,
      )
      .replace('SETUP_TOKEN=\n', `SETUP_TOKEN=${randomBytes(32).toString('hex')}\n`),
    { mode: 0o600 },
  );
  console.log('已创建 .env 并生成本地加密密钥。');
} else {
  const existing = readFileSync('.env', 'utf8');
  if (!/^SETUP_TOKEN=[0-9a-f]{64}\r?$/im.test(existing)) {
    const value = `SETUP_TOKEN=${randomBytes(32).toString('hex')}`;
    writeFileSync(
      '.env',
      /^SETUP_TOKEN=.*$/m.test(existing)
        ? existing.replace(/^SETUP_TOKEN=.*$/m, value)
        : `${existing.trimEnd()}\n${value}\n`,
      { mode: 0o600 },
    );
    console.log('已补充首次网页初始化安装码，现有数据库与加密密钥保持不变。');
  }
  console.log('.env 已存在，保留现有配置。');
}
console.log('下一步：pnpm infra:up → pnpm db:generate → pnpm db:migrate → pnpm db:seed → pnpm dev');
console.log('或者通过 Docker 运行：docker compose up -d --build --wait');
console.log('首次打开用户端 /setup，使用 .env 中 SETUP_TOKEN 创建平台管理员；不要分享该值。');
