import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
if (!existsSync('.env')) {
  const template = readFileSync('.env.example', 'utf8');
  writeFileSync(
    '.env',
    template.replace(
      'CHANNEL_ENCRYPTION_KEY=\n',
      `CHANNEL_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}\n`,
    ),
    { mode: 0o600 },
  );
  console.log('已创建 .env 并生成本地加密密钥。');
} else {
  console.log('.env 已存在，保留现有配置。');
}
console.log('下一步：pnpm infra:up → pnpm db:generate → pnpm db:migrate → pnpm db:seed → pnpm dev');
console.log('或者通过 Docker 运行：docker compose up -d --build --wait');
console.log(
  '首次打开用户端 /setup，设置用户名和密码创建平台管理员。反代访问前配置 .env 中 WEB_ORIGIN / ADMIN_ORIGIN 为实际入口。',
);
