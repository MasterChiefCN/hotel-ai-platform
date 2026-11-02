import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const installer = readFileSync('deploy.sh', 'utf8').replaceAll('\r\n', '\n');
const backupFunction = installer.match(/^backup_database\(\) \{\n[\s\S]*?^\}/m)?.[0];
if (!backupFunction) throw new Error('Missing installer backup function');
const bash =
  process.platform === 'win32'
    ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'bin', 'bash.exe')
    : 'bash';

function backup(mode: string) {
  const root = mkdtempSync(join(tmpdir(), 'hotel-ai-backup-'));
  try {
    for (const file of ['.env', 'compose.yaml', 'deployed-version']) {
      writeFileSync(join(root, file), 'test-only');
    }
    mkdirSync(join(root, 'payload'));
    writeFileSync(join(root, 'payload', 'picture.txt'), 'persistent-picture');
    // 执行部署脚本本身的备份函数；仅替换 Docker，不访问真实数据库或数据卷。
    const result = spawnSync(bash, ['--noprofile', '--norc', '-s', '--', mode], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
      input: `set -Eeuo pipefail
umask 077
DEPLOY_DIR=$(pwd)
MODE=$1
random_hex() { printf 'fixture'; }
date() { printf 'test-time'; }
say() { printf '%s\\n' "$*"; }
die() { printf '%s\\n' "$*" >&2; exit 1; }
dc() {
  printf 'test:docker:%s\\n' "$*" >&2
  case "$*" in
    'up -d --wait --wait-timeout 180 postgres redis'|'stop --timeout 30 web admin api worker') ;;
    'exec -T postgres pg_dump -U hotel -d hotel_ai --format=custom') printf 'test-database-dump' ;;
    'exec -T postgres pg_restore --list') cat >/dev/null ;;
    'config --volumes')
      if [[ $MODE == config-failure ]]; then printf 'storage_data\\n'; return 17; fi
      if [[ $MODE == no-storage ]]; then printf 'postgres_data\\nredis_data\\n'; return; fi
      printf 'storage_data\\n'
      # 超过管道缓冲区，稳定复现 grep -q 提前退出导致的 SIGPIPE。
      for ((i=0; i<2048; i++)); do printf 'extra_volume_%064d\\n' "$i"; done
      ;;
    'run --rm -T --no-deps --entrypoint tar api -C /app/data/storage -czf - .')
      [[ $MODE != archive-failure ]] || return 18
      tar -C "$DEPLOY_DIR/payload" -czf - .
      ;;
    'run --rm -T --no-deps --entrypoint tar api -tzf -')
      [[ $MODE != validation-failure ]] || return 19
      tar -tzf -
      ;;
    *) printf 'Unexpected Docker command\\n' >&2; return 99 ;;
  esac
}
${backupFunction}
backup_database
printf 'test:may-start-migration\\n'
`,
    });
    if (result.error) throw result.error;
    const directory = join(root, 'backups', 'test-time-fixture');
    const archive = join(directory, 'local-storage.tar.gz');
    let restored: string | undefined;
    if (existsSync(archive)) {
      const extract = spawnSync(
        bash,
        ['-c', 'tar -xOzf backups/test-time-fixture/local-storage.tar.gz ./picture.txt'],
        { cwd: root, encoding: 'utf8', timeout: 5000 },
      );
      if (extract.error) throw extract.error;
      expect(extract.status).toBe(0);
      restored = extract.stdout;
    }
    return {
      ...result,
      database: existsSync(join(directory, 'database.dump')),
      restored,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('部署更新必须完成本地文件备份后再迁移', () => {
  it('卷名出现在输出开头时完整读取列表，生成可恢复的真实归档', () => {
    const result = backup('storage-first');
    expect(result.status).toBe(0);
    expect(result.database).toBe(true);
    expect(result.restored).toBe('persistent-picture');
    expect(result.stdout).toContain('Local storage backup saved:');
    expect(result.stdout).toContain('test:may-start-migration');
  });
  it('卷配置查询失败时终止更新，不能将错误当作没有文件卷', () => {
    const result = backup('config-failure');
    expect(result.status).toBe(17);
    expect(result.restored).toBeUndefined();
    expect(result.stdout).not.toContain('test:may-start-migration');
  });
  it.each([
    ['archive-failure', 18],
    ['validation-failure', 19],
  ])('%s 时不发布不完整归档或继续迁移', (mode, status) => {
    const result = backup(mode);
    expect(result.status).toBe(status);
    expect(result.restored).toBeUndefined();
    expect(result.stdout).not.toContain('test:may-start-migration');
  });
  it('不含文件卷的旧配置仍完成数据库备份', () => {
    const result = backup('no-storage');
    expect(result.status).toBe(0);
    expect(result.database).toBe(true);
    expect(result.restored).toBeUndefined();
    expect(result.stderr).not.toContain('--entrypoint tar');
    expect(result.stdout).toContain('test:may-start-migration');
  });
});
