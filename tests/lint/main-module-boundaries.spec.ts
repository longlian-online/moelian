import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from './run-oxlint.ts';

const MAIN_COMPOSABLES_DIR = resolve(REPO_ROOT, 'apps/main/app/composables');
const MAIN_UTILS_DIR = resolve(REPO_ROOT, 'apps/main/app/utils');

const COMPOSABLE_FILE_RE = /^use[A-Z]\w*\.ts$/;
const EXPORTED_USE_FN_RE = /^export\s+(?:const|function|async\s+function)\s+use[A-Z]\w*/m;
const UTILS_FORBIDDEN_CONTEXT_CALL_RE =
  /\b(?:use[A-Z]\w*|tryUseNuxtApp|navigateTo|provide|inject|onMounted|onBeforeUnmount|onUnmounted|onScopeDispose)\s*\(/;

const listTsFiles = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => entry.name)
    .toSorted();

describe('apps/main composables 与 utils 边界门禁', () => {
  it('app/composables/ 下所有文件均按 use*.ts 命名并导出至少一个 use* 组合式函数', () => {
    const violations: Array<string> = [];
    for (const fileName of listTsFiles(MAIN_COMPOSABLES_DIR)) {
      if (!COMPOSABLE_FILE_RE.test(fileName)) {
        violations.push(`apps/main/app/composables/${fileName}: 文件名必须以 use[A-Z]* 开头`);
        continue;
      }
      const source = readFileSync(resolve(MAIN_COMPOSABLES_DIR, fileName), 'utf8');
      if (!EXPORTED_USE_FN_RE.test(source)) {
        violations.push(`apps/main/app/composables/${fileName}: 缺少导出的 use* 函数`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('app/utils/ 下所有文件均不调用 Vue/Nuxt 组合式函数或运行时上下文 API', () => {
    const violations: Array<string> = [];
    for (const fileName of listTsFiles(MAIN_UTILS_DIR)) {
      const source = readFileSync(resolve(MAIN_UTILS_DIR, fileName), 'utf8');
      const match = UTILS_FORBIDDEN_CONTEXT_CALL_RE.exec(source);
      if (match) {
        violations.push(`apps/main/app/utils/${fileName}: 禁止调用上下文 API ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
