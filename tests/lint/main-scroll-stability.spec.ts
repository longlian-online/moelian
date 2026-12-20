import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from './run-oxlint.ts';

const MAIN_APP_DIR = resolve(REPO_ROOT, 'apps/main/app');
const MAIN_LAYOUT_CSS = resolve(MAIN_APP_DIR, 'assets/css/layout.css');
const MAIN_SCROLL_LOCK_PLUGIN = resolve(MAIN_APP_DIR, 'plugins/vuetify-scroll-lock.ts');

const EXPLICIT_BLOCK_STRATEGY_RE = /(?::?scroll-strategy|scrollStrategy)\s*[=:]\s*['"`]block['"`]/;
const VUETIFY_SCROLL_BLOCKED_RE = /\bv-overlay-scroll-blocked\b/;
const HTML_STABLE_GUTTER_RE = /html\s*\{[^}]*scrollbar-gutter:\s*stable;/;
const HTML_LOCK_RULE_RE = /html\.moelian-scroll-locked\s*\{([^}]*)\}/;
const OVERFLOW_Y_HIDDEN_RE = /overflow-y:\s*hidden;/;
const POSITION_FIXED_RE = /position:\s*fixed/;

const collectSourceFiles = (dir: string): Array<string> => {
  const results: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.name.endsWith('.vue') || entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
};

describe('apps/main 滚动条零抖动与浮层锁滚门禁', () => {
  it('根样式永久预留 scrollbar-gutter: stable 且锁滚类不使用 position: fixed', () => {
    const css = readFileSync(MAIN_LAYOUT_CSS, 'utf8');
    expect(css).toMatch(HTML_STABLE_GUTTER_RE);
    const lockRuleMatch = HTML_LOCK_RULE_RE.exec(css);
    expect(lockRuleMatch?.[1]).toBeDefined();
    expect(lockRuleMatch?.[1]).toMatch(OVERFLOW_Y_HIDDEN_RE);
    expect(lockRuleMatch?.[1]).not.toMatch(POSITION_FIXED_RE);
  });

  it('全局 Vuetify 锁滚插件覆盖 VOverlay / VDialog / VBottomSheet 默认策略', () => {
    const pluginSource = readFileSync(MAIN_SCROLL_LOCK_PLUGIN, 'utf8');
    expect(pluginSource).toContain("nuxtApp.hook('vuetify:configuration'");
    expect(pluginSource).toContain('VOverlay:');
    expect(pluginSource).toContain('VDialog:');
    expect(pluginSource).toContain('VBottomSheet:');
    expect(pluginSource).toContain('createMoelianScrollLockStrategy');
  });

  it('禁止任何主站源码显式回退 Vuetify 内置 scroll-strategy="block" 或耦合 v-overlay-scroll-blocked', () => {
    const violations: Array<string> = [];
    for (const filePath of collectSourceFiles(MAIN_APP_DIR)) {
      const content = readFileSync(filePath, 'utf8');
      const rel = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
      if (EXPLICIT_BLOCK_STRATEGY_RE.test(content)) {
        violations.push(`${rel}: 禁止显式声明 scroll-strategy="block"`);
      }
      if (VUETIFY_SCROLL_BLOCKED_RE.test(content)) {
        violations.push(`${rel}: 禁止依赖 Vuetify 内置 v-overlay-scroll-blocked`);
      }
    }
    expect(violations).toEqual([]);
  });
});
