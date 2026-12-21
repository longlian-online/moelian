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

const SWR_RULE = 'defineRouteRules({ cache: { swr: true, maxAge: 600, staleMaxAge: 3600 } });';
const CSR_RULE =
  "defineRouteRules({ ssr: false, headers: { 'cache-control': 'public, max-age=0, s-maxage=300', 'x-robots-tag': 'noindex, follow' } });";

ruleTester.run('main-ssr-safety', mainSsrSafety, {
  valid: [
    {
      filename: '/repo/apps/main/app/pages/manga/[id]/index.vue',
      code: [
        "import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';",
        SWR_RULE,
        'const parsed = PublicWorkIdParamsSchema.safeParse({ id: "1" });',
        'export const id = parsed.success ? parsed.data.id : null;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/classify/[tagId].vue',
      code: [
        "import { PublicTagIdParamsSchema } from '@moelian/contracts/public';",
        SWR_RULE,
        'const parsed = PublicTagIdParamsSchema.safeParse({ tagId: "2" });',
        'export const tagId = parsed.success ? parsed.data.tagId : null;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: ['definePageMeta({ hideFooter: false });', SWR_RULE].join('\n'),
    },
    {
      filename: '/repo/apps/main/app/pages/contact.vue',
      code: [CSR_RULE].join('\n'),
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
      filename: '/repo/apps/main/app/composables/useSiteTheme.ts',
      code: ['export const cookie = useCookie("site-theme-seasonal");'].join('\n'),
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
        SWR_RULE,
        'definePageMeta({ validate: (route) => PublicWorkIdParamsSchema.safeParse(route.params).success });',
      ].join('\n'),
      errors: [{ messageId: 'noPageMetaValidate' }],
    },
    {
      filename: '/repo/apps/main/app/pages/classify/[tagId].vue',
      code: [SWR_RULE, 'const id = Number(route.params.tagId);', 'export const tagId = id;'].join(
        '\n',
      ),
      errors: [{ messageId: 'dynamicPageMustValidateParams' }],
    },
    {
      filename: '/repo/apps/main/app/pages/manga/index.vue',
      code: [
        "import { createORPCClient } from '@orpc/client';",
        "import { OpenAPILink } from '@orpc/openapi/fetch';",
        SWR_RULE,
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
      filename: '/repo/apps/main/app/pages/about.vue',
      code: ['definePageMeta({ hideFooter: false });'].join('\n'),
      errors: [{ messageId: 'pageMustDefineRouteRules' }],
    },
    {
      filename: '/repo/apps/main/app/pages/about.vue',
      code: ['const rule = { ssr: false };', 'defineRouteRules(rule);'].join('\n'),
      errors: [{ messageId: 'pageMustDefineRouteRules' }],
    },
    {
      filename: '/repo/apps/main/app/pages/about.vue',
      code: ['defineRouteRules({});'].join('\n'),
      errors: [{ messageId: 'pageMustDefineRouteRules' }],
    },
    {
      filename: '/repo/apps/main/app/pages/about.vue',
      code: ['const ttl = 180;', 'defineRouteRules({ cache: { swr: true, maxAge: ttl } });'].join(
        '\n',
      ),
      errors: [{ messageId: 'pageMustDefineRouteRules' }],
    },
    {
      filename: '/repo/apps/main/app/composables/useDevice.ts',
      code: ['export const ua = useRequestHeaders(["user-agent"]);'].join('\n'),
      errors: [{ messageId: 'noRequestHeadersInMainApp' }],
    },
    {
      filename: '/repo/apps/main/app/components/common/AnimeTags.vue',
      code: ['export const pref = useCookie("showEndingTags");'].join('\n'),
      errors: [{ messageId: 'noUnboundedCookieInL1' }],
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
  it('在真实 .vue 页面上拦截 definePageMeta({ validate })、缺省 defineRouteRules、useRequestHeaders、非白名单 useCookie 与散落 width matchMedia', () => {
    const id = `${process.pid}_${randomUUID().slice(0, 8)}`;
    const result = lintTemporaryMainFile(
      `apps/main/app/pages/[probe${id}].vue`,
      [
        '<script setup lang="ts">',
        'definePageMeta({ validate: () => false });',
        'const headers = useRequestHeaders(["user-agent"]);',
        'const pref = useCookie("custom-pref");',
        'const narrow = window.matchMedia("(max-width: 760px)").matches;',
        '</script>',
        '<template><div>{{ narrow }} {{ headers }} {{ pref }}</div></template>',
        '',
      ].join('\n'),
    );

    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(main-ssr-safety)');
    expect(result.output).toContain('definePageMeta({ validate })');
    expect(result.output).toContain('defineRouteRules');
    expect(result.output).toContain('useRequestHeaders');
    expect(result.output).toContain('useCookie');
    expect(result.output).toContain('matchMedia');
    expect(result.output).toContain('*ParamsSchema');
  });
});
