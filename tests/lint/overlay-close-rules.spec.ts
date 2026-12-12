import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { noUnsafeOverlayClose } from '../../lint/rules/no-unsafe-overlay-close.mts';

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

ruleTester.run('no-unsafe-overlay-close', noUnsafeOverlayClose, {
  valid: [
    'export const GoodCaller = ({ open, target, setOpen }: { open: boolean; target: { id: number } | null; setOpen: (v: boolean) => void }) => <ChapterRenameDialog isOpen={open} target={target} onOpenChange={setOpen} />;\n',
    'export const GoodBackdrop = ({ isOpen, target, onOpenChange }: { isOpen: boolean; target: { id: number } | null; onOpenChange: (v: boolean) => void }) => { const effectiveOpen = isOpen && target !== null; return <Modal.Backdrop isOpen={effectiveOpen} onOpenChange={onOpenChange} />; };\n',
    'export const GoodPreview = ({ isOpen, preview, onOpenChange }: { isOpen: boolean; preview: { contentType: string } | null; onOpenChange: (v: boolean) => void }) => { const isNovelOpen = isOpen && preview !== null && preview.contentType === "Novel"; return <Modal.Backdrop isOpen={isNovelOpen} onOpenChange={onOpenChange} />; };\n',
    'export const GoodNestedCloseFlag = ({ isOpen, setOverlayOpen, onOpenChange }: { isOpen: boolean; setOverlayOpen: (v: boolean) => void; onOpenChange: (v: boolean) => void }) => <MangaChapterEditDialog isOpen={isOpen} onOpenChange={(nextOpen) => { if (!nextOpen) { setOverlayOpen(false); } onOpenChange(nextOpen); }} />;\n',
    'export const GoodLightbox = ({ open, items, setOpen }: { open: boolean; items: Array<string>; setOpen: (v: boolean) => void }) => <Lightbox open={open} items={items} onOpenChange={setOpen} />;\n',
    'export const NonOverlay = ({ item, setItem }: { item: string | null; setItem: (v: string | null) => void }) => <ItemPanel isOpen={item !== null} onOpenChange={(open) => { if (!open) { setItem(null); } }} />;\n',
  ],
  invalid: [
    {
      code: 'export const BadCallerOpen = ({ target, setOpen }: { target: { id: number } | null; setOpen: (v: boolean) => void }) => <ChapterRenameDialog isOpen={target !== null} target={target} onOpenChange={setOpen} />;\n',
      errors: [{ messageId: 'coupledOpenState' }],
    },
    {
      code: 'export const BadBackdropDirect = ({ payload }: { payload: { id: number } | null }) => <Modal.Backdrop isOpen={payload !== null} onOpenChange={() => {}} />;\n',
      errors: [{ messageId: 'coupledOpenState' }],
    },
    {
      code: 'export const BadBackdropVar = ({ admin }: { admin: { id: number } | null }) => { const effectiveOpen = admin !== null; return <Modal.Backdrop isOpen={effectiveOpen} onOpenChange={() => {}} />; };\n',
      errors: [{ messageId: 'coupledOpenState' }],
    },
    {
      code: 'export const BadPreviewWithoutBool = ({ preview }: { preview: { contentType: string } | null }) => { const isNovelOpen = preview !== null && preview.contentType === "Novel"; return <Modal.Backdrop isOpen={isNovelOpen} onOpenChange={() => {}} />; };\n',
      errors: [{ messageId: 'coupledOpenState' }],
    },
    {
      code: 'export const BadBooleanCast = ({ item }: { item: { id: number } | null }) => <Lightbox open={Boolean(item)} />;\n',
      errors: [{ messageId: 'coupledOpenState' }],
    },
    {
      code: 'export const BadClearInOnOpenChange = ({ open, setOpen, setEditingTag }: { open: boolean; setOpen: (v: boolean) => void; setEditingTag: (v: null) => void }) => <TagFormDialog open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) { setEditingTag(null); } }} />;\n',
      errors: [{ messageId: 'clearPayloadOnClose' }],
    },
    {
      code: 'export const BadClearInOnClose = ({ open, setEditingAdmin }: { open: boolean; setEditingAdmin: (v: null) => void }) => <EditAdminNicknameDialog isOpen={open} onClose={() => setEditingAdmin(null)} />;\n',
      errors: [{ messageId: 'clearPayloadOnClose' }],
    },
    {
      code: 'export const BadClearViaLocalHandler = ({ open, setOpen, setItems }: { open: boolean; setOpen: (v: boolean) => void; setItems: (v: Array<never>) => void }) => { const handleOpenChange = (nextOpen: boolean) => { setOpen(nextOpen); if (!nextOpen) { setItems([]); } }; return <Lightbox open={open} onOpenChange={handleOpenChange} />; };\n',
      errors: [{ messageId: 'clearPayloadOnClose' }],
    },
  ],
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');
const ADMIN_PROBE_DIR = 'apps/admin/src';

const lintTemporaryAdminFile = (source: string) => {
  const probePath = resolve(
    REPO_ROOT,
    ADMIN_PROBE_DIR,
    `__overlay_close_probe_${process.pid}_${randomUUID().slice(0, 8)}.tsx`,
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

describe('moelian/no-unsafe-overlay-close CLI integration', () => {
  it.each([
    {
      name: '弹窗显隐直接耦合数据非空判据',
      code: [
        "import { Modal } from '@heroui/react';",
        '',
        'export const Probe = ({ target }: { target: { id: number } | null }) => (',
        '  <Modal.Backdrop isOpen={target !== null} onOpenChange={() => {}} />',
        ');',
        '',
      ].join('\n'),
    },
    {
      name: '关闭分支清空展示数据状态',
      code: [
        "import { useState } from 'react';",
        '',
        'const DemoDialog = (_props: { open: boolean; onOpenChange: (next: boolean) => void }) => null;',
        '',
        'export const Probe = () => {',
        '  const [open, setOpen] = useState(false);',
        '  const [_item, setItem] = useState<{ id: number } | null>(null);',
        '  return (',
        '    <DemoDialog',
        '      open={open}',
        '      onOpenChange={(nextOpen) => {',
        '        setOpen(nextOpen);',
        '        if (!nextOpen) {',
        '          setItem(null);',
        '        }',
        '      }}',
        '    />',
        '  );',
        '};',
        '',
      ].join('\n'),
    },
  ])('拦截违规场景：$name', ({ code }) => {
    const result = lintTemporaryAdminFile(code);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(no-unsafe-overlay-close)');
  });

  it('放行显隐布尔与载荷分离且关闭不置空的标准写法', () => {
    const good = lintTemporaryAdminFile(
      [
        "import { Modal } from '@heroui/react';",
        "import { useState } from 'react';",
        '',
        'export const Probe = ({ target }: { target: { id: number } | null }) => {',
        '  const [open, setOpen] = useState(false);',
        '  return (',
        '    <Modal.Backdrop isOpen={open && target !== null} onOpenChange={setOpen}>',
        '      <Modal.Container>',
        '        <Modal.Dialog>{target !== null ? <span>{target.id}</span> : null}</Modal.Dialog>',
        '      </Modal.Container>',
        '    </Modal.Backdrop>',
        '  );',
        '};',
        '',
      ].join('\n'),
    );
    expect(good.status).toBe(0);
  });
});
