import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { mainSsrSafety } from '../../lint/rules/main-ssr-safety.mts';
import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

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
      filename: '/repo/apps/main/app/composables/useUserApi.ts',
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
      filename: '/repo/apps/main/app/lib/legacy-preference-cookies.ts',
      code: ['export const raw = document.cookie;'].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/components/layout/BackToTop.vue',
      code: [
        'export const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;',
        'export const hover = window.matchMedia("(hover: hover)").matches;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/composables/usePageSeo.ts',
      code: ['useSeoMeta({ title: "moelian" });'].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/app.vue',
      code: ['useSeoMeta({ ogSiteName: "moelian" });'].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['usePageSeo({ title: "百合漫画", description: "漫画列表" });'].join('\n'),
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
    {
      filename: '/repo/apps/main/app/composables/useDevice.ts',
      code: ['export const ua = useRequestHeaders(["user-agent"]);'].join('\n'),
      errors: [{ messageId: 'noRequestHeadersInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/composables/useDevice.ts',
      code: ['export const ua = useRequestHeader("user-agent");'].join('\n'),
      errors: [{ messageId: 'noRequestHeadersInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/lib/legacy-preference-cookies.ts',
      code: ['export const pref = useCookie("site-theme-seasonal");'].join('\n'),
      errors: [{ messageId: 'noCookieInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/composables/useSiteTheme.ts',
      code: ['export const pref = useCookie("site-theme-seasonal");'].join('\n'),
      errors: [{ messageId: 'noCookieInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/stores/settings.ts',
      code: ['export const raw = document.cookie;'].join('\n'),
      errors: [{ messageId: 'noDocumentCookieInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/components/common/AnimeTags.vue',
      code: ['window.document.cookie = "showEndingTags=true; path=/";'].join('\n'),
      errors: [{ messageId: 'noDocumentCookieInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['const event = useRequestEvent();', 'if (event) setResponseStatus(event, 503);'].join(
        '\n',
      ),
      errors: [{ messageId: 'noManualSsrStatusInApp' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['useSeoMeta({ title: "百合漫画" });'].join('\n'),
      errors: [{ messageId: 'noDirectUseSeoMeta' }],
    },
    {
      filename: '/repo/apps/main/app/components/common/WorkDetail.vue',
      code: ['useSeoMeta({ description: "作品详情" });'].join('\n'),
      errors: [{ messageId: 'noDirectUseSeoMeta' }],
    },
    {
      filename: '/repo/apps/main/app/error.vue',
      code: ['useSeoMeta({ robots: "noindex, follow" });'].join('\n'),
      errors: [{ messageId: 'noDirectUseSeoMeta' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['useServerSeoMeta({ title: "百合漫画" });'].join('\n'),
      errors: [{ messageId: 'noDirectUseSeoMeta' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: [
        "import { useSeoMeta as setMeta, useServerSeoMeta } from '#imports';",
        'setMeta({ title: "x" });',
        'useServerSeoMeta({ title: "y" });',
      ].join('\n'),
      errors: [
        { messageId: 'noDirectUseSeoMeta' },
        { messageId: 'noDirectUseSeoMeta' },
        { messageId: 'noDirectUseSeoMeta' },
      ],
    },
  ],
});

const lintTemporaryMainFile = (relativePath: string, source: string) => {
  const probePath = resolve(REPO_ROOT, relativePath);
  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('moelian/main-ssr-safety CLI integration', () => {
  it('在真实 .vue 页面上拦截 definePageMeta({ validate })、useRequestHeader(s)、useCookie、document.cookie、散落 width matchMedia 与裸 useSeoMeta', () => {
    const id = `${process.pid}_${randomUUID().slice(0, 8)}`;
    const result = lintTemporaryMainFile(
      `apps/main/app/pages/[.oxlint-probe-${id}].vue`,
      [
        '<script setup lang="ts">',
        'definePageMeta({ validate: () => false });',
        'const headers = useRequestHeaders(["user-agent"]);',
        'const singleHeader = useRequestHeader("user-agent");',
        'const pref = useCookie("custom-pref");',
        'const rawCookie = document.cookie;',
        'const narrow = window.matchMedia("(max-width: 760px)").matches;',
        'useSeoMeta({ title: "probe" });',
        'useServerSeoMeta({ title: "probe-ssr" });',
        '</script>',
        '<template><div>{{ narrow }} {{ headers }} {{ singleHeader }} {{ pref }} {{ rawCookie }}</div></template>',
        '',
      ].join('\n'),
    );

    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(main-ssr-safety)');
    expect(result.output).toContain('definePageMeta({ validate })');
    expect(result.output).toContain('useRequestHeaders');
    expect(result.output).toContain('useRequestHeader');
    expect(result.output).toContain('useCookie');
    expect(result.output).toContain('document.cookie');
    expect(result.output).toContain('matchMedia');
    expect(result.output).toContain('usePageSeo');
    expect(result.output).toContain('*ParamsSchema');
  });
});
