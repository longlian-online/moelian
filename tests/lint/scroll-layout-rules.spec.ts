import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { noFlexScrollContainer } from '../../lint/rules/no-flex-scroll-container.mts';
import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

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

ruleTester.run('no-flex-scroll-container', noFlexScrollContainer, {
  valid: [
    'export const Box = () => <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto"><div className="flex min-h-full flex-col gap-2.5" /></div>;\n',
    'export const Tabs = () => <div className="flex gap-1 overflow-x-auto" />;\n',
    'export const Shell = ({ contained }: { contained: boolean }) => <div className={cn(contained ? "flex min-h-0 flex-1 flex-col lg:overflow-hidden" : "studio-scrollbar min-h-0 flex-1 lg:overflow-y-auto")} />;\n',
    'export const DialogBody = () => <Modal.Body className="mt-0! studio-scrollbar py-4"><div className="flex flex-col gap-4" /></Modal.Body>;\n',
    'export const DrawerBody = () => <Drawer.Body className="studio-scrollbar p-5"><div className="flex flex-col gap-5" /></Drawer.Body>;\n',
    'export const FullBleedDrawerBody = () => <Drawer.Body className="m-0 studio-scrollbar-auto p-0"><nav className="px-2.5 py-3" /></Drawer.Body>;\n',
    'export const OutsideModal = () => <Modal.Body className="flex flex-col gap-4 overflow-y-visible" />;\n',
    'export const FormModal = () => <form className="flex min-h-0 flex-1 flex-col"><Modal.Header /><Modal.Body className="studio-scrollbar py-4" /><Modal.Footer /></form>;\n',
    'export const NormalForm = () => <form className="flex flex-col gap-4"><input /></form>;\n',
  ],
  invalid: [
    {
      code: 'export const BadSidebar = () => <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3" />;\n',
      errors: [{ messageId: 'flexColScroll' }],
    },
    {
      code: 'export const BadCn = ({ busy }: { busy: boolean }) => <div className={cn("flex flex-col overflow-auto", busy ? "opacity-75" : null)} />;\n',
      errors: [{ messageId: 'flexColScroll' }],
    },
    {
      code: 'export const BadModalBody = () => <Modal.Body className="flex flex-col gap-4 py-4" />;\n',
      errors: [{ messageId: 'builtInScrollBody' }],
    },
    {
      code: 'export const BadDrawerBody = () => <Drawer.Body className="flex flex-col p-0" />;\n',
      errors: [{ messageId: 'builtInScrollBody' }],
    },
    {
      code: 'export const BadAlertBody = () => <AlertDialog.Body className="flex flex-col gap-2" />;\n',
      errors: [{ messageId: 'builtInScrollBody' }],
    },
    {
      code: 'export const BrokenFormChain = () => <form noValidate><Modal.Header /><Modal.Body className="py-4" /><Modal.Footer /></form>;\n',
      errors: [{ messageId: 'formScrollChain' }],
    },
    {
      code: 'export const MissingMinH0Form = () => <form className="flex flex-col"><Modal.Body className="py-4" /></form>;\n',
      errors: [{ messageId: 'formScrollChain' }],
    },
    {
      code: 'export const ClippedModalBody = () => <Modal.Body className="m-0 mt-0! studio-scrollbar px-0 py-4" />;\n',
      errors: [{ messageId: 'dialogFocusBufferStripped' }],
    },
    {
      code: 'export const ZeroPxAlertBody = () => <AlertDialog.Body className="px-0 py-3" />;\n',
      errors: [{ messageId: 'dialogFocusBufferStripped' }],
    },
    {
      code: 'export const UnpairedDrawerBody = () => <Drawer.Body className="studio-scrollbar-auto p-0" />;\n',
      errors: [{ messageId: 'drawerUnpairedZeroPadding' }],
    },
  ],
});

const ADMIN_PROBE_DIR = 'apps/admin/src';

const lintTemporaryAdminFile = (source: string) => {
  const probePath = resolve(
    REPO_ROOT,
    ADMIN_PROBE_DIR,
    `__scroll_layout_probe_${process.pid}_${randomUUID().slice(0, 8)}.tsx`,
  );

  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('moelian/no-flex-scroll-container CLI integration', () => {
  it.each([
    {
      name: 'flex-col 纵向滚动容器',
      code: 'export const Probe = () => <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" />;\n',
    },
    {
      name: 'HeroUI Modal.Body 直接叠加 flex-col',
      code: [
        "import { Modal } from '@heroui/react';",
        '',
        'export const Probe = () => <Modal.Body className="flex flex-col gap-4 py-4" />;',
        '',
      ].join('\n'),
    },
    {
      name: '未维护滚动链的弹窗表单',
      code: [
        "import { Modal } from '@heroui/react';",
        '',
        'export const Probe = () => (',
        '  <form noValidate>',
        '    <Modal.Body className="py-4" />',
        '  </form>',
        ');',
        '',
      ].join('\n'),
    },
    {
      name: '弹窗 Modal.Body 清除水平聚焦环缓冲',
      code: [
        "import { Modal } from '@heroui/react';",
        '',
        'export const Probe = () => <Modal.Body className="m-0 mt-0! px-0 py-4" />;',
        '',
      ].join('\n'),
    },
    {
      name: '抽屉 Drawer.Body 未配对清零水平边距的 p-0',
      code: [
        "import { Drawer } from '@heroui/react';",
        '',
        'export const Probe = () => <Drawer.Body className="studio-scrollbar-auto p-0" />;',
        '',
      ].join('\n'),
    },
  ])('拦截违规场景：$name', ({ code }) => {
    const result = lintTemporaryAdminFile(code);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(no-flex-scroll-container)');
  });

  it('放行块级滚动视口 + 内层 flex-col 栈的标准结构', () => {
    const good = lintTemporaryAdminFile(
      [
        "import { Modal } from '@heroui/react';",
        '',
        'export const Probe = () => (',
        '  <form className="flex min-h-0 flex-1 flex-col" noValidate>',
        '    <Modal.Body className="studio-scrollbar py-4">',
        '      <div className="flex flex-col gap-4">',
        '        <section className="overflow-hidden rounded-xl border border-separator" />',
        '      </div>',
        '    </Modal.Body>',
        '  </form>',
        ');',
        '',
      ].join('\n'),
    );
    expect(good.status).toBe(0);
  });
});
