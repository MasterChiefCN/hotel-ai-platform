import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
function stepScript(name: string) {
  const step = workflow.split(`      - name: ${name}\n`)[1]?.split('\n      - name: ')[0];
  if (!step) throw new Error(`Missing CI step: ${name}`);
  const block = step.split('        run: |\n')[1];
  const script = block
    ? block
        .split('\n')
        .map((line) => line.slice(10))
        .join('\n')
    : step.split('        run: ')[1]?.split('\n')[0];
  if (!script) throw new Error(`Missing CI script: ${name}`);
  return script;
}
function runSteps(failedPulls: number, startupStatus = 0) {
  const bash =
    process.platform === 'win32'
      ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'bin', 'bash.exe')
      : 'bash';
  // 直接执行实际工作流脚本，用函数替换 Docker 和等待；不访问镜像仓库或启动容器。
  const result = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
    encoding: 'utf8',
    timeout: 5000,
    input: `set -euo pipefail
pulls=0
docker() {
  printf 'test:docker:%s\\n' "$*"
  case "$*" in
    'compose pull --policy missing postgres redis')
      pulls=$((pulls + 1))
      if [ "$pulls" -le ${failedPulls} ]; then
        echo '502 Bad Gateway' >&2
        return 1
      fi
      return 0
      ;;
    'compose up -d --wait --wait-timeout 120 --no-build --pull never')
      return ${startupStatus}
      ;;
    *) echo 'Unexpected Docker command' >&2; return 99 ;;
  esac
}
sleep() { printf 'test:sleep:%s\\n' "$1"; }
${stepScript('Pull infrastructure images with retries')}
${stepScript('Start complete Compose stack')}
`,
  });
  if (result.error) throw result.error;
  return {
    ...result,
    events: result.stdout
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.startsWith('test:')),
  };
}
const pull = 'test:docker:compose pull --policy missing postgres redis';
const up = 'test:docker:compose up -d --wait --wait-timeout 120 --no-build --pull never';

describe('CI 基础镜像拉取重试与启动门槛', () => {
  it('首次成功就启动本地镜像，不等待或重拉应用镜像', () => {
    const result = runSteps(0);
    expect(result.status).toBe(0);
    expect(result.events).toEqual([pull, up]);
  });
  it('镜像仓库两次 502 后恢复，按退避拉取成功后仅启动一次', () => {
    const result = runSteps(2);
    expect(result.status).toBe(0);
    expect(result.events).toEqual([pull, 'test:sleep:5', pull, 'test:sleep:10', pull, up]);
  });
  it('持续失败最多拉取四次，不启动容器且最终失败', () => {
    const result = runSteps(4);
    expect(result.status).toBe(1);
    expect(result.events).toEqual([
      pull,
      'test:sleep:5',
      pull,
      'test:sleep:10',
      pull,
      'test:sleep:15',
      pull,
    ]);
    expect(result.stderr).toContain('failed after 4 attempts');
  });
  it('拉取成功后的启动错误直接失败，不重试启动或迁移', () => {
    const result = runSteps(0, 42);
    expect(result.status).toBe(42);
    expect(result.events).toEqual([pull, up]);
  });
});
