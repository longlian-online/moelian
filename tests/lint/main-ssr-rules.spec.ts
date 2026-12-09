import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { mainSsrSafety } from '../../lint/rules/main-ssr-safety.mts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      lang: 'ts',
    },
  },
});

ruleTester.run('main-ssr-safety', mainSsrSafety, {
  valid: [
    {
      filename: '/repo/apps/main/app/pages/manga/[id]/index.vue',
      code: [
        "import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';",
        'const parsed = PublicWorkIdParamsSchema.safeParse({ id: "1" });',
        'export const id = parsed.success ? parsed.data.id : null;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/classify/[tagId].vue',
      code: [
        "import { PublicTagIdParamsSchema } from '@moelian/contracts/public';",
        'const parsed = PublicTagIdParamsSchema.safeParse({ tagId: "2" });',
        'export const tagId = parsed.success ? parsed.data.tagId : null;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['definePageMeta({ hideFooter: false });'].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/composables/usePublicApi.ts',
      code: [
        "import { createORPCClient } from '@orpc/client';",
        "import { OpenAPILink } from '@orpc/openapi/fetch';",
        'export const refs = [createORPCClient, OpenAPILink];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/composables/useDevice.ts',
      code: ['export const q = window.matchMedia("(max-width: 760px)");'].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/components/layout/BackToTop.vue',
      code: [
        'export const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;',
        'export const hover = window.matchMedia("(hover: hover)").matches;',
      ].join('\n'),
    },
  ],
  invalid: [
    {
      filename: '/repo/apps/main/app/pages/manga/[id]/index.vue',
      code: [
        "import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';",
        'definePageMeta({ validate: (route) => PublicWorkIdParamsSchema.safeParse(route.params).success });',
      ].join('\n'),
      errors: [{ messageId: 'noPageMetaValidate' }],
    },
    {
      filename: '/repo/apps/main/app/pages/classify/[tagId].vue',
      code: ['const id = Number(route.params.tagId);', 'export const tagId = id;'].join('\n'),
      errors: [{ messageId: 'dynamicPageMustValidateParams' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: [
        "import { createORPCClient } from '@orpc/client';",
        "import { OpenAPILink } from '@orpc/openapi/fetch';",
        'export const refs = [createORPCClient, OpenAPILink];',
      ].join('\n'),
      errors: [{ messageId: 'noDirectOrpcClient' }, { messageId: 'noDirectOrpcClient' }],
    },
    {
      filename: '/repo/apps/main/app/components/layout/BaseNav.vue',
      code: ['export const compact = window.matchMedia("(max-width: 760px)").matches;'].join('\n'),
      errors: [{ messageId: 'noAdHocViewportMediaQuery' }],
    },
  ],
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

const lintTemporaryMainFile = (relativePath: string, source: string) => {
  const probePath = resolve(REPO_ROOT, relativePath);
  writeFileSync(probePath, source, 'utf8');
  try {
    const result = spawnSync(process.execPath, [OXLINT_BIN, '--deny-warnings', probePath], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (result.error) {
      throw result.error;
    }
    return {
      status: result.status,
      output: `${result.stdout}\n${result.stderr}`,
    };
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('moelian/main-ssr-safety CLI integration', () => {
  it('在真实 .vue 页面上拦截 definePageMeta({ validate }) 与散落 width matchMedia', () => {
    const id = `${process.pid}_${randomUUID().slice(0, 8)}`;
    const result = lintTemporaryMainFile(
      `apps/main/app/pages/[probe${id}].vue`,
      [
        '<script setup lang="ts">',
        'definePageMeta({ validate: () => false });',
        'const narrow = window.matchMedia("(max-width: 760px)").matches;',
        '</script>',
        '<template><div>{{ narrow }}</div></template>',
        '',
      ].join('\n'),
    );

    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(main-ssr-safety)');
    expect(result.output).toContain('definePageMeta({ validate })');
    expect(result.output).toContain('matchMedia');
    expect(result.output).toContain('*ParamsSchema');
  });
});
