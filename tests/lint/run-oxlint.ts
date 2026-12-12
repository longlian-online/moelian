import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

interface OxlintRunResult {
  status: number | null;
  output: string;
}

// oxlint 在 GITHUB_ACTIONS=true 下默认切到 github 格式并丢弃 help 行，固定 default 保证跨环境输出一致
export const runOxlint = (targetPath: string): OxlintRunResult => {
  const result = spawnSync(
    process.execPath,
    [OXLINT_BIN, '--format', 'default', '--deny-warnings', targetPath],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    },
  );

  if (result.error) {
    throw result.error;
  }

  return {
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
  };
};
