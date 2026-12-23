import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from './run-oxlint.ts';

const MAIN_APP_DIR = resolve(REPO_ROOT, 'apps/main/app');
const MAIN_COMPOSABLES_DIR = resolve(MAIN_APP_DIR, 'composables');
const MAIN_UTILS_DIR = resolve(MAIN_APP_DIR, 'utils');

const COMPOSABLE_FILE_RE = /^use[A-Z]\w*\.ts$/;
const EXPORTED_USE_FN_RE = /^export\s+(?:const|function|async\s+function)\s+use[A-Z]\w*/m;
const UTILS_FORBIDDEN_CONTEXT_CALL_RE =
  /\b(?:use[A-Z]\w*|tryUseNuxtApp|navigateTo|provide|inject|onMounted|onBeforeUnmount|onUnmounted|onScopeDispose)\s*\(/;
const SCOPED_STYLE_BLOCK_RE = /<style\b[^>]+scoped\b[^>]*>([\s\S]*?)<\/style>/g;
const WHITESPACE_RE = /\s/;

const listVueFiles = (dir: string): Array<string> => {
  const results: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('[.oxlint-probe-')) continue;
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listVueFiles(fullPath));
    } else if (entry.name.endsWith('.vue')) {
      results.push(fullPath);
    }
  }
  return results;
};

const findTrailingSelectorsAfterGlobal = (css: string): Array<string> => {
  const found: Array<string> = [];
  let cursor = 0;
  while (cursor < css.length) {
    const start = css.indexOf(':global(', cursor);
    if (start === -1) break;
    let depth = 1;
    let index = start + ':global('.length;
    while (index < css.length && depth > 0) {
      const ch = css[index];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      index += 1;
    }
    let after = index;
    while (after < css.length && WHITESPACE_RE.test(css[after] ?? '')) {
      after += 1;
    }
    const nextChar = css[after];
    if (nextChar !== undefined && nextChar !== ',' && nextChar !== '{') {
      const endOfSelector = css.indexOf('{', after);
      found.push(css.slice(start, endOfSelector === -1 ? after + 24 : endOfSelector).trim());
    }
    cursor = index;
  }
  return found;
};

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

  it('所有 .vue <style scoped> 中禁止在 :global(...) 之后拼接后代选择器（Vue SFC 会静默丢弃后半截）', () => {
    const violations: Array<string> = [];
    for (const filePath of listVueFiles(MAIN_APP_DIR)) {
      const source = readFileSync(filePath, 'utf8');
      const rel = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
      for (const match of source.matchAll(SCOPED_STYLE_BLOCK_RE)) {
        const css = match[1] ?? '';
        for (const snippet of findTrailingSelectorsAfterGlobal(css)) {
          violations.push(`${rel}: 请将整条选择器包入 :global(...)，发现非法拼接 -> ${snippet}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
