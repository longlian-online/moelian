import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const LEGACY_HOOKS_PATH = '.githooks';
const LEFTHOOK_ENTRY = 'node_modules/lefthook/bin/index.js';
const LEADING_DOT_SLASH_RE = /^\.\//;
const TRAILING_SLASH_RE = /\/+$/;
const LINE_SPLIT_RE = /\r?\n/;

const isCiEnvironment = (): boolean => {
  const value = process.env.CI;
  return Boolean(value && value !== '0' && value !== 'false');
};

const normalizeHooksPath = (value: string): string =>
  value
    .trim()
    .replaceAll('\\', '/')
    .replace(LEADING_DOT_SLASH_RE, '')
    .replace(TRAILING_SLASH_RE, '');

const readGitHooksPaths = (scope: 'local' | 'all'): Array<string> => {
  try {
    const args =
      scope === 'local'
        ? ['config', '--local', '--get-all', 'core.hooksPath']
        : ['config', '--get-all', 'core.hooksPath'];
    const output = execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output
      .split(LINE_SPLIT_RE)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
};

export const prepareHooks = (): void => {
  if (isCiEnvironment() || !existsSync('.git') || !existsSync('lefthook.yml')) {
    return;
  }
  if (!existsSync(LEFTHOOK_ENTRY)) {
    return;
  }

  const allHooksPaths = readGitHooksPaths('all');
  const localHooksPaths = readGitHooksPaths('local');

  // 若存在全局/工作树自定义 core.hooksPath 或非旧版 .githooks 的本地路径，原样保留并跳过，避免半迁移或中断 pnpm install。
  if (
    allHooksPaths.length !== localHooksPaths.length ||
    !localHooksPaths.every((item) => normalizeHooksPath(item) === LEGACY_HOOKS_PATH)
  ) {
    return;
  }

  // 从旧版手动 `git config core.hooksPath .githooks`（含 ./ 与尾部 / 变体）平滑迁移至 lefthook。
  if (localHooksPaths.length > 0) {
    execFileSync('git', ['config', '--local', '--unset-all', 'core.hooksPath'], {
      stdio: 'ignore',
    });
  }

  execFileSync(process.execPath, [LEFTHOOK_ENTRY, 'install'], {
    stdio: 'inherit',
  });
};
