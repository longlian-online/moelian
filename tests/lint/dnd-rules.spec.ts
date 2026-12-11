import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { noUnsafeDnd } from '../../lint/rules/no-unsafe-dnd.mts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      lang: 'tsx',
    },
  },
});

ruleTester.run('no-unsafe-dnd', noUnsafeDnd, {
  valid: [
    [
      "import { useSortableItem } from '@/components/dnd/SortableProvider';",
      'export const Row = ({ id, index, disabled }: { id: string; index: number; disabled: boolean }) => {',
      '  const { ref, handleRef } = useSortableItem({ id, index, disabled });',
      '  return (',
      '    <div ref={ref}>',
      '      <button ref={handleRef} className="cursor-grab touch-none" type="button">drag</button>',
      '    </div>',
      '  );',
      '};',
    ].join('\n'),
    [
      "import { useSortableItem } from '@/components/dnd/SortableProvider';",
      'export const Card = ({ id, index, measureRef }: { id: string; index: number; measureRef?: (el: HTMLDivElement | null) => void }) => {',
      '  const { ref, handleRef } = useSortableItem({ id, index });',
      '  const bindRef = (node: HTMLDivElement | null) => { ref(node); measureRef?.(node); };',
      '  return (',
      '    <div ref={bindRef}>',
      '      <button ref={handleRef} className={cn("inline-flex touch-none", "cursor-grab")} type="button">drag</button>',
      '    </div>',
      '  );',
      '};',
    ].join('\n'),
    [
      "import { useVirtualizer } from '@tanstack/react-virtual';",
      "import { SortableProvider } from '@/components/dnd/SortableProvider';",
      'export const FlatVirtualGrid = ({ items }: { items: Array<string> }) => {',
      '  const virtualizer = useVirtualizer({ count: items.length, getScrollElement: () => null, estimateSize: () => 200 });',
      '  const rows = virtualizer.getVirtualItems();',
      '  const visible = rows.length > 0 ? items.slice(0, rows.length) : [];',
      '  return <SortableProvider getItemId={(x) => x} items={items} renderOverlay={(x) => <div>{x}</div>} onCommit={() => undefined}>{() => <div>{visible.map((x) => <div key={x}>{x}</div>)}</div>}</SortableProvider>;',
      '};',
    ].join('\n'),
    [
      "import { useVirtualizer } from '@tanstack/react-virtual';",
      'export const ReadOnlyStrip = ({ items }: { items: Array<string> }) => {',
      '  const virtualizer = useVirtualizer({ count: items.length, getScrollElement: () => null, estimateSize: () => 56 });',
      '  return <div>{virtualizer.getVirtualItems().map((row) => <button key={row.key} type="button">{items[row.index]}</button>)}</div>;',
      '};',
    ].join('\n'),
  ],
  invalid: [
    {
      code: [
        "import { useSortableItem } from '@/components/dnd/SortableProvider';",
        'export const BadConditionalRef = ({ id, index, disabled }: { id: string; index: number; disabled: boolean }) => {',
        '  const { ref } = useSortableItem({ id, index, disabled });',
        '  return <div ref={disabled ? undefined : ref} />;',
        '};',
      ].join('\n'),
      errors: [{ messageId: 'conditionalSortableRef' }],
    },
    {
      code: [
        "import { useSortableItem } from '@/components/dnd/SortableProvider';",
        'export const BadHandleTouch = ({ id, index }: { id: string; index: number }) => {',
        '  const { ref, handleRef } = useSortableItem({ id, index });',
        '  return <div ref={ref}><button ref={handleRef} className="cursor-grab" type="button">drag</button></div>;',
        '};',
      ].join('\n'),
      errors: [{ messageId: 'missingHandleTouchNone' }],
    },
    {
      code: [
        "import { m } from 'motion/react';",
        "import { useSortableItem } from '@/components/dnd/SortableProvider';",
        'export const BadMotionLayout = ({ id, index }: { id: string; index: number }) => {',
        '  const { ref } = useSortableItem({ id, index });',
        '  return <m.div ref={ref} layout />;',
        '};',
      ].join('\n'),
      errors: [{ messageId: 'sortableMotionLayout' }],
    },
    {
      code: [
        "import { useVirtualizer } from '@tanstack/react-virtual';",
        "import { SortableProvider } from '@/components/dnd/SortableProvider';",
        'export const BadRowVirtualGrid = ({ items }: { items: Array<string> }) => {',
        '  const virtualizer = useVirtualizer({ count: 2, getScrollElement: () => null, estimateSize: () => 280 });',
        '  return <SortableProvider getItemId={(x) => x} items={items} renderOverlay={(x) => <div>{x}</div>} onCommit={() => undefined}>{() => <div>{virtualizer.getVirtualItems().map((row) => <div key={row.key}>{items.map((x) => <div key={x}>{x}</div>)}</div>)}</div>}</SortableProvider>;',
        '};',
      ].join('\n'),
      errors: [{ messageId: 'rowGroupedVirtualSortable' }],
    },
    {
      code: [
        "import { OptimisticSortingPlugin } from '@dnd-kit/dom/sortable';",
        'export const plugins = [OptimisticSortingPlugin];',
      ].join('\n'),
      errors: [
        { messageId: 'optimisticSortingForbidden' },
        { messageId: 'optimisticSortingForbidden' },
      ],
    },
  ],
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

const lintTemporaryAdminFile = (relativeDir: string, source: string) => {
  const probePath = resolve(
    REPO_ROOT,
    relativeDir,
    `TempDndProbe${process.pid}${randomUUID().replaceAll('-', '').slice(0, 8)}.tsx`,
  );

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

describe('admin DnD lint guardrails CLI integration', { timeout: 15_000 }, () => {
  it('拦截业务层绕过 @/components/dnd 直接导入 @dnd-kit/*', () => {
    const result = lintTemporaryAdminFile(
      'apps/admin/src/features/chapters',
      [
        "import { useSortable } from '@dnd-kit/react/sortable';",
        '',
        'export const Probe = () => {',
        '  const { ref } = useSortable({ id: "a", index: 0 });',
        '  return <div ref={ref} />;',
        '};',
        '',
      ].join('\n'),
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('no-restricted-imports');
    expect(result.output).toContain('禁止绕过 @/components/dnd 直接导入 @dnd-kit/*');
  });

  it('即使在 @/components/dnd 适配层内也禁止导入 OptimisticSortingPlugin', () => {
    const result = lintTemporaryAdminFile(
      'apps/admin/src/components/dnd',
      [
        "import { OptimisticSortingPlugin } from '@dnd-kit/dom/sortable';",
        '',
        'export const bad = [OptimisticSortingPlugin];',
        '',
      ].join('\n'),
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('no-restricted-imports');
    expect(result.output).toContain('moelian(no-unsafe-dnd)');
  });

  it('拦截 Sortable 节点条件解绑 ref、把手缺失 touch-none 与行包裹虚拟列表', () => {
    const result = lintTemporaryAdminFile(
      'apps/admin/src/features/chapters',
      [
        "import { useSortableItem } from '@/components/dnd/SortableProvider';",
        '',
        'export const Probe = ({ disabled }: { disabled: boolean }) => {',
        '  const { ref, handleRef } = useSortableItem({ id: "a", index: 0, disabled });',
        '  return (',
        '    <div ref={disabled ? undefined : ref}>',
        '      <button ref={handleRef} className="cursor-grab" type="button">drag</button>',
        '    </div>',
        '  );',
        '};',
        '',
      ].join('\n'),
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(no-unsafe-dnd)');
  });

  it('放行符合受控契约的 SortableProvider + useSortableItem 写法', () => {
    const result = lintTemporaryAdminFile(
      'apps/admin/src/features/chapters',
      [
        "import { useSortableItem } from '@/components/dnd/SortableProvider';",
        '',
        'export const Probe = ({ disabled }: { disabled: boolean }) => {',
        '  const { ref, handleRef } = useSortableItem({ id: "a", index: 0, disabled });',
        '  return (',
        '    <div ref={ref}>',
        '      <button ref={handleRef} className="cursor-grab touch-none" type="button">drag</button>',
        '    </div>',
        '  );',
        '};',
        '',
      ].join('\n'),
    );
    expect(result.status).toBe(0);
  });
});
