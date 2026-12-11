import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');
const ADMIN_PROBE_DIR = 'apps/admin/src';
const THEME_CSS_PATH = resolve(REPO_ROOT, 'apps/admin/src/styles/theme.css');
const TV_HELPER_PATH = resolve(REPO_ROOT, 'apps/admin/src/lib/tv.ts');

const THEME_TEXT_RE = /^\s*--text-([a-z0-9-]+):/gm;
const UTILITY_DURATION_RE = /^@utility\s+duration-([a-z0-9-]+)\s*\{/gm;

const extractNames = (css: string, pattern: RegExp): Array<string> =>
  Array.from(css.matchAll(pattern), (match) => match[1] ?? '').filter(
    (name) => name.length > 0 && name !== '*' && !name.includes('--'),
  );

const lintTemporaryAdminFile = (source: string, extension: '.ts' | '.tsx' = '.tsx') => {
  const probePath = resolve(
    REPO_ROOT,
    ADMIN_PROBE_DIR,
    `__tailwind_probe_${process.pid}_${randomUUID().slice(0, 8)}${extension}`,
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

describe('apps/admin Tailwind v4 语义化主题系统与 Lint 门禁', () => {
  it('theme.css 使用现代 @utility 声明且自定义刻度与 src/lib/tv.ts 保持同步', () => {
    const themeCss = readFileSync(THEME_CSS_PATH, 'utf8');
    const tvSource = readFileSync(TV_HELPER_PATH, 'utf8');

    expect(themeCss).not.toContain('@layer utilities');
    expect(themeCss).toContain('--color-scrim: var(--scrim);');
    expect(themeCss).toContain('--color-on-scrim: var(--on-scrim);');
    expect(themeCss).toContain('@custom-variant mouse');

    const textTokens = extractNames(themeCss, THEME_TEXT_RE);
    expect(textTokens.length).toBeGreaterThan(0);
    for (const token of textTokens) {
      expect(tvSource).toContain(`'${token}'`);
    }

    const durationTokens = extractNames(themeCss, UTILITY_DURATION_RE);
    expect(durationTokens.length).toBeGreaterThan(0);
    for (const token of durationTokens) {
      expect(tvSource).toContain(`'${token}'`);
    }
  });

  it.each([
    {
      name: '未注册的未知类名',
      code: 'export const Probe = () => <div className="studio-nonexistent" />;\n',
      expectedRule: 'better-tailwindcss(no-unknown-classes)',
    },
    {
      name: 'arbitrary 色值',
      code: 'export const Probe = () => <div className="bg-[#996866]" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: 'Tailwind 默认彩色色板',
      code: 'export const Probe = () => <div className="bg-gray-100 text-red-500" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: '裸 white / black 颜色',
      code: 'export const Probe = () => <div className="border-t-white/10 bg-black/50 text-white" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: '手写字号与阴影任意值',
      code: 'export const Probe = () => <div className="text-[11px] shadow-[0_2px_8px_rgba(0,0,0,0.1)]" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: '裸数字动效时长',
      code: 'export const Probe = () => <div className="transition-opacity duration-150" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: 'Tailwind v3 已弃用类 flex-shrink-0',
      code: 'export const Probe = () => <div className="flex-shrink-0" />;\n',
      expectedRule: 'better-tailwindcss(no-deprecated-classes)',
    },
    {
      name: 'Tailwind v3 遗留写法 break-words 与非规范像素值',
      code: 'export const Probe = () => <p className="w-[220px] break-words">内容</p>;\n',
      expectedRule: 'better-tailwindcss(enforce-canonical-classes)',
    },
    {
      name: '动态拼接类名',
      code: 'export const Probe = ({ tone }: { tone: string }) => <div className={`bg-${tone}`} />;\n',
      expectedRule: 'better-tailwindcss(no-concatenated-classes)',
    },
    {
      name: '自定义 *ClassName 属性违规',
      code: 'const Box = ({ contentClassName }: { contentClassName: string }) => <div className={contentClassName} />;\nexport const Probe = () => <Box contentClassName="text-white" />;\n',
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: 'HeroUI *Variants 调用中的 className 违规',
      code: "const buttonVariants = (opts: { className?: string }) => opts.className ?? '';\nexport const Probe = () => <div className={buttonVariants({ className: 'text-[11px]' })} />;\n",
      expectedRule: 'better-tailwindcss(no-restricted-classes)',
    },
    {
      name: '绕过 @/lib/tv 直接导入 tailwind-variants',
      code: "import { tv } from 'tailwind-variants';\nexport const probeStyles = tv({ base: 'flex' });\n",
      expectedRule: 'no-restricted-imports',
      extension: '.ts' as const,
    },
  ])('拦截违规场景：$name', ({ code, expectedRule, extension }) => {
    const result = lintTemporaryAdminFile(code, extension);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(expectedRule);
  });

  it('放行 HeroUI 语义色、scrim/on-scrim、text-2xs、@utility 与合理业务容器尺寸', () => {
    const result = lintTemporaryAdminFile(
      [
        "import { cn, tv } from '@/lib/tv';",
        '',
        "const probeVariants = tv({ base: 'inline-flex text-2xs/tight text-on-scrim' });",
        '',
        'export const Probe = ({ active }: { active: boolean }) => (',
        '  <div',
        '    className={cn(',
        "      'grid max-w-[82vw] bg-scrim/65 shadow-overlay transition-opacity duration-state',",
        "      'lg:grid-cols-[280px_minmax(0,1fr)]',",
        "      'mouse:opacity-0',",
        "      'mouse:hover:opacity-100',",
        "      active ? 'studio-press bg-accent-soft text-accent-soft-foreground' : 'text-muted',",
        '    )}',
        '  >',
        '    <span className={probeVariants()}>ok</span>',
        '  </div>',
        ');',
        '',
      ].join('\n'),
    );

    expect(result.status).toBe(0);
  });
});
