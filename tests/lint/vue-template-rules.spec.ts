import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

const lintTemporaryMainComponent = (source: string) => {
  const token = `${process.pid}${randomUUID().replaceAll('-', '').slice(0, 8)}`;
  const probePath = resolve(REPO_ROOT, `apps/main/app/components/ProbeTemplateCasing${token}.vue`);
  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('apps/main Vue 模板组件命名门禁', () => {
  it('拦截自动导入的 Vuetify 与自研组件 kebab-case 标签写法', () => {
    const result = lintTemporaryMainComponent(
      [
        '<script setup lang="ts">',
        'const label = "提交";',
        '</script>',
        '<template>',
        '  <div>',
        '    <v-btn>{{ label }}</v-btn>',
        '    <user-avatar />',
        '  </div>',
        '</template>',
        '',
      ].join('\n'),
    );

    expect(result.status).not.toBe(0);
    expect(result.output).toContain('vize(vue/component-name-in-template-casing)');
  });

  it('放行全量 PascalCase 组件标签与原生 DOM 透传事件', () => {
    const result = lintTemporaryMainComponent(
      [
        '<script setup lang="ts">',
        'const open = ref(false);',
        '</script>',
        '<template>',
        '  <VSheet @contextmenu.prevent="open = !open">',
        '    <VBtn variant="text">确认</VBtn>',
        '    <UserAvatar />',
        '    <NuxtLink to="/manga">漫画</NuxtLink>',
        '  </VSheet>',
        '</template>',
        '',
      ].join('\n'),
    );

    expect(result.status).toBe(0);
  });
});
