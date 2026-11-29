import { spawnSync } from 'node:child_process';

const GLOB_META_PATTERN = /[*?[\]{}]/;
const OXLINT_ENTRY = 'node_modules/oxlint/bin/oxlint';
const OXLINT_VIZE_ENTRY = 'node_modules/oxlint-plugin-vize/bin/oxlint-vize';

const runLinter = (entry: string, targets: ReadonlyArray<string>): number => {
  if (targets.length === 0) {
    return 0;
  }

  const result = spawnSync(
    process.execPath,
    [entry, '--type-aware', '--deny-warnings', '--no-error-on-unmatched-pattern', ...targets],
    { stdio: 'inherit' },
  );

  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
};

const files = process.argv.slice(2);

// oxlint-plugin-vize@0.789.0 会把含 `[id]` 等 glob 元字符的路径交给 fs.globSync，
// 与普通 .vue 文件混跑时会跳过这些文件的 vize/* 与 Vue 类型感知规则；
// 暂存检查拆给原生 oxlint 兜底常规规则，全仓 `pnpm run lint`（目录模式）会完整覆盖 `[id].vue` 的类型感知规则。
const globMetaFiles = files.filter((file) => GLOB_META_PATTERN.test(file));
const normalFiles = files.filter((file) => !GLOB_META_PATTERN.test(file));

const normalStatus = runLinter(OXLINT_VIZE_ENTRY, normalFiles);
const globMetaStatus = runLinter(OXLINT_ENTRY, globMetaFiles);

process.exitCode = normalStatus !== 0 ? normalStatus : globMetaStatus;
