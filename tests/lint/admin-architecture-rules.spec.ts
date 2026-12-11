import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { adminArchitecture } from '../../lint/rules/admin-architecture.mts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      lang: 'tsx',
    },
  },
});

ruleTester.run('admin-architecture', adminArchitecture, {
  valid: [
    {
      filename: '/repo/apps/admin/src/hooks/useCopyFeedback.ts',
      code: 'export const useCopyFeedback = () => ({ copied: false });',
    },
    {
      filename: '/repo/apps/admin/src/features/tags/TagsPage.tsx',
      code: 'export const TagsPage = () => <div />;',
    },
    {
      filename: '/repo/apps/admin/src/lib/orpc/client.ts',
      code: [
        "import { createORPCClient } from '@orpc/client';",
        "import { OpenAPILink } from '@orpc/openapi/fetch';",
        'export const refs = [createORPCClient, OpenAPILink];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/app/router.tsx',
      code: [
        "import { configureAuthRuntime } from '@/features/auth/auth-refresh';",
        "import { configureOrpcAuth } from '@/lib/orpc/client';",
        'export const refs = [configureAuthRuntime, configureOrpcAuth];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/routes/_authenticated/tags.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "import { warmQuery } from '@/lib/query-client';",
        "export const Route = createFileRoute('/_authenticated/tags')({",
        "  staticData: { title: '标签策展墙', navPath: '/tags', transition: { kind: 'top', index: 2 } },",
        '  loaderDeps: ({ search }) => search,',
        '  loader: ({ context, deps }) => {',
        '    warmQuery(context.queryClient, deps);',
        '  },',
        '});',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/routes/login.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "export const Route = createFileRoute('/login')({",
        "  staticData: { transition: { kind: 'auth' } },",
        '});',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/tests/lib/orpc/client.test.ts',
      code: [
        "import { configureOrpcAuth, resetOrpcAuthForTests } from '@/lib/orpc/client';",
        'export const refs = [configureOrpcAuth, resetOrpcAuthForTests];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/components/dnd/SortableProvider.tsx',
      code: [
        'export const useSortableItem = () => ({ isDragging: false });',
        'export const SortableProvider = () => <div />;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/components/FragmentView.tsx',
      code: 'export const FragmentView = () => <>ok</>;',
    },
    {
      filename: resolve(REPO_ROOT, 'apps/admin/src/features/works/work-display.ts'),
      code: [
        "import type { StatusBadgeTone } from '@/components/StatusBadge';",
        'export type Tone = StatusBadgeTone;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/admin/src/features/upload/useUploadSnapshot.ts',
      code: "import { useSyncExternalStore } from 'react';\nexport const ref = useSyncExternalStore;",
    },
    {
      filename: '/repo/apps/admin/src/features/works/work-display.ts',
      code: "import type { ReactNode } from 'react';\nexport type Slot = ReactNode;",
    },
  ],
  invalid: [
    {
      filename: '/repo/apps/admin/src/hooks/ui-hooks.ts',
      code: 'export const useFoo = () => 1;',
      errors: [{ messageId: 'hooksFileNaming' }],
    },
    {
      filename: '/repo/apps/admin/src/hooks/useBadge.tsx',
      code: 'export const useBadge = () => <span />;',
      errors: [{ messageId: 'hooksFileNaming' }],
    },
    {
      filename: '/repo/apps/admin/src/features/tags/TagsPage.tsx',
      code: [
        'export interface TagsPageViewProps { open: boolean }',
        'export const TagsPageView = () => <div />;',
      ].join('\n'),
      errors: [{ messageId: 'noPageViewExport' }, { messageId: 'noPageViewExport' }],
    },
    {
      filename: '/repo/apps/admin/src/features/tags/TagsPage.tsx',
      code: [
        "import { configureOrpcAuth, resetOrpcAuthForTests } from '@/lib/orpc/client';",
        "import { createORPCClient } from '@orpc/client';",
        'export const refs = [configureOrpcAuth, resetOrpcAuthForTests, createORPCClient];',
        'export const TagsPage = () => <div />;',
      ].join('\n'),
      errors: [
        { messageId: 'compositionRootOnly' },
        { messageId: 'noTestResetInProd' },
        { messageId: 'noDirectOrpcClient' },
      ],
    },
    {
      filename: '/repo/apps/admin/src/lib/orpc/error.ts',
      code: "import { OpenAPILink } from '@orpc/openapi/fetch';\nexport const link = OpenAPILink;",
      errors: [{ messageId: 'noDirectOrpcClient' }],
    },
    {
      filename: '/repo/apps/admin/src/features/works/WorkCoverWorkbench.tsx',
      code: [
        'export const usePendingWorkCover = () => ({ kind: "unchanged" });',
        'export const WorkCoverWorkbench = () => <div />;',
      ].join('\n'),
      errors: [{ messageId: 'noFeatureHookInTsx' }],
    },
    {
      filename: '/repo/apps/admin/src/components/StudioSelect.tsx',
      code: "export const STUDIO_SELECT_VALUE_CLASS = 'text-xs';",
      errors: [{ messageId: 'noJsxFreeTsx' }],
    },
    {
      filename: resolve(REPO_ROOT, 'apps/admin/src/features/works/hooks/useProbe.ts'),
      code: [
        "import { WorkCoverWorkbench } from '../WorkCoverWorkbench';",
        'export const ref = WorkCoverWorkbench;',
      ].join('\n'),
      errors: [{ messageId: 'noTsImportTsxValue' }],
    },
    {
      filename: '/repo/apps/admin/src/features/works/hooks/useProbe.ts',
      code: [
        "import { WorkCoverWorkbench } from '../WorkCoverWorkbench.tsx';",
        'export const ref = WorkCoverWorkbench;',
      ].join('\n'),
      errors: [{ messageId: 'noTsImportTsxValue' }],
    },
    {
      filename: '/repo/apps/admin/src/routes/_authenticated/tags.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "export const Route = createFileRoute('/_authenticated/tags')({",
        '  component: () => <div />,',
        '});',
      ].join('\n'),
      errors: [{ messageId: 'routeMustDeclareStaticData' }],
    },
    {
      filename: '/repo/apps/admin/src/routes/_authenticated/tags.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "const DYNAMIC_TITLE = '标签';",
        "export const Route = createFileRoute('/_authenticated/tags')({",
        "  staticData: { title: DYNAMIC_TITLE, navPath: '/tags', transition: { kind: 'top', index: 2 } },",
        '});',
      ].join('\n'),
      errors: [{ messageId: 'routeStaticDataMustBePureScalar' }],
    },
    {
      filename: '/repo/apps/admin/src/routes/_authenticated/tags.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "export const Route = createFileRoute('/_authenticated/tags')({",
        "  staticData: { title: '标签', navPath: '/tags', transition: { kind: 'top', index: 2 } },",
        '  loader: async ({ context }) => {',
        "    await context.queryClient.ensureQueryData({ queryKey: ['tags'] });",
        '  },',
        '});',
      ].join('\n'),
      errors: [
        { messageId: 'routeLoaderMustBeNonBlocking' },
        { messageId: 'routeLoaderForbiddenMethod' },
      ],
    },
    {
      filename: '/repo/apps/admin/src/routes/_authenticated/tags.tsx',
      code: [
        "import { createFileRoute } from '@tanstack/react-router';",
        "export const Route = createFileRoute('/_authenticated/tags')({",
        "  staticData: { title: '标签', navPath: '/tags', transition: { kind: 'top', index: 2 } },",
        '  loader: ({ context }) => {',
        "    void context.queryClient.prefetchQuery({ queryKey: ['tags'] });",
        '  },',
        '});',
      ].join('\n'),
      errors: [{ messageId: 'routeLoaderForbiddenMethod' }],
    },
    {
      filename: '/repo/apps/admin/src/features/chapters/manga/manga-pages.ts',
      code: "import { useState } from 'react';\nexport const useCols = () => useState(4);",
      errors: [{ messageId: 'noReactInPlainFeatureTs' }],
    },
    {
      filename: '/repo/apps/admin/src/features/auth/auth-form-ui.tsx',
      code: 'export const PasswordField = () => <div />;',
      errors: [{ messageId: 'componentTsxFileNaming' }],
    },
    {
      filename: '/repo/apps/admin/src/components/bad-button.tsx',
      code: 'export const BadButton = () => <button type="button" />;',
      errors: [{ messageId: 'componentTsxFileNaming' }],
    },
  ],
});

describe('admin-architecture CLI integration', () => {
  it('在真实 Oxlint 配置下拦截 apps/admin/src/features 导出 *PageView', () => {
    const probePath = resolve(
      REPO_ROOT,
      'apps/admin/src/features/tags',
      `__admin_arch_probe_${process.pid}_${randomUUID().slice(0, 8)}.tsx`,
    );
    writeFileSync(probePath, 'export const SamplePageView = () => <div />;\n', 'utf8');
    try {
      const result = spawnSync(process.execPath, [OXLINT_BIN, '--deny-warnings', probePath], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      const output = `${result.stdout}\n${result.stderr}`;
      expect(result.status).not.toBe(0);
      expect(output).toContain('moelian(admin-architecture)');
      expect(output).toContain('SamplePageView');
    } finally {
      rmSync(probePath, { force: true });
    }
  });

  it('在真实 Oxlint 配置下拦截 .ts 值导入 .tsx 与 features/**/*.tsx 导出 useXxx Hook', () => {
    const tsProbePath = resolve(
      REPO_ROOT,
      'apps/admin/src/features/works/hooks',
      `__admin_arch_ts_probe_${process.pid}_${randomUUID().slice(0, 8)}.ts`,
    );
    const tsxHookProbePath = resolve(
      REPO_ROOT,
      'apps/admin/src/features/works',
      `__admin_arch_tsx_probe_${process.pid}_${randomUUID().slice(0, 8)}.tsx`,
    );
    writeFileSync(
      tsProbePath,
      "import { WorkCoverWorkbench } from '../WorkCoverWorkbench';\nexport const ref = WorkCoverWorkbench;\n",
      'utf8',
    );
    writeFileSync(
      tsxHookProbePath,
      'export const useLeakyFeatureHook = () => 1;\nexport const ProbeView = () => <div />;\n',
      'utf8',
    );
    const jsxFreeProbePath = resolve(
      REPO_ROOT,
      'apps/admin/src/components',
      `__admin_arch_no_jsx_probe_${process.pid}_${randomUUID().slice(0, 8)}.tsx`,
    );
    writeFileSync(jsxFreeProbePath, "export const PURE_CLASS = 'text-xs';\n", 'utf8');
    try {
      const tsResult = spawnSync(process.execPath, [OXLINT_BIN, '--deny-warnings', tsProbePath], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      const tsOutput = `${tsResult.stdout}\n${tsResult.stderr}`;
      expect(tsResult.status).not.toBe(0);
      expect(tsOutput).toContain('moelian(admin-architecture)');
      expect(tsOutput).toContain('../WorkCoverWorkbench');

      const tsxResult = spawnSync(
        process.execPath,
        [OXLINT_BIN, '--deny-warnings', tsxHookProbePath],
        {
          cwd: REPO_ROOT,
          encoding: 'utf8',
        },
      );
      const tsxOutput = `${tsxResult.stdout}\n${tsxResult.stderr}`;
      expect(tsxResult.status).not.toBe(0);
      expect(tsxOutput).toContain('moelian(admin-architecture)');
      expect(tsxOutput).toContain('useLeakyFeatureHook');

      const jsxFreeResult = spawnSync(
        process.execPath,
        [OXLINT_BIN, '--deny-warnings', jsxFreeProbePath],
        {
          cwd: REPO_ROOT,
          encoding: 'utf8',
        },
      );
      const jsxFreeOutput = `${jsxFreeResult.stdout}\n${jsxFreeResult.stderr}`;
      expect(jsxFreeResult.status).not.toBe(0);
      expect(jsxFreeOutput).toContain('moelian(admin-architecture)');
      expect(jsxFreeOutput).toContain('非路由 .tsx 文件必须包含 JSX 视图语法');
    } finally {
      rmSync(tsProbePath, { force: true });
      rmSync(tsxHookProbePath, { force: true });
      rmSync(jsxFreeProbePath, { force: true });
    }
  });
});
