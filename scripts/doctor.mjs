import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
let failed = false;
for (const [label, command, args] of [
  ['Node', 'node', ['--version']],
  ['Docker Compose', 'docker', ['compose', 'version']],
]) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  const ok = result.status === 0;
  console.log(`${ok ? 'OK' : 'MISSING'} ${label}: ${ok ? result.stdout.trim() : '请安装后重试'}`);
  failed ||= !ok;
}
console.log(`${existsSync('.env') ? 'OK' : 'MISSING'} .env (pnpm run setup)`);
failed ||= !existsSync('.env');
process.exitCode = failed ? 1 : 0;
