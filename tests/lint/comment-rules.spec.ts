import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { maxCommentLines } from '../../lint/rules/max-comment-lines.mts';
import { singleLineJsdoc } from '../../lint/rules/single-line-jsdoc.mts';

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

ruleTester.run('max-comment-lines', maxCommentLines, {
  valid: [
    '// Single-line rationale.\nexport const a = 1;\n',
    '// Line 1.\n// Line 2.\nexport const a = 1;\n',
    '// Line 1.\n// Line 2.\nexport const a = 1;\n// Line 3.\nexport const b = 2;\n',
    '// Line 1.\n// Line 2.\n\n// Line 3.\n// Line 4.\nexport const a = 1;\n',
    '/**\n * Prose line 1.\n * Prose line 2.\n */\nexport const a = 1;\n',
    '/**\n * Prose line 1.\n * Prose line 2.\n *\n * @example\n * const x = a;\n * const y = x + 1;\n */\nexport const a = 1;\n',
    '/**\n * @example\n * const x = 1;\n * const y = 2;\n * const z = 3;\n */\nexport const a = 1;\n',
    'export const a = 1; // Trailing rationale.\n',
  ],
  invalid: [
    {
      code: '// Line 1.\n// Line 2.\n// Line 3.\nexport const a = 1;\n',
      errors: [{ messageId: 'line', line: 1 }],
    },
    {
      code: '// Line 1.\n// Line 2.\n// Line 3.\n// Line 4.\nexport const a = 1;\n',
      errors: [{ messageId: 'line', line: 1 }],
    },
    {
      code: '/**\n * Line 1.\n * Line 2.\n * Line 3.\n */\nexport const a = 1;\n',
      errors: [{ messageId: 'block', line: 1 }],
    },
    {
      code: '/**\n * Line 1.\n * Line 2.\n * Line 3.\n *\n * @example\n * const x = 1;\n */\nexport const a = 1;\n',
      errors: [{ messageId: 'block', line: 1 }],
    },
    {
      code: '/*\n * Line 1.\n * Line 2.\n * Line 3.\n */\nexport const a = 1;\n',
      errors: [{ messageId: 'line', line: 1 }],
    },
  ],
});

ruleTester.run('single-line-jsdoc', singleLineJsdoc, {
  valid: [
    '/** One line. */\nexport const a = 1;\n',
    '/**\n * Line 1.\n * Line 2.\n */\nexport const a = 1;\n',
    '/**\n * One line.\n *\n * @example\n * const x = 1;\n */\nexport const a = 1;\n',
    '/*\n * Multi-line plain block.\n */\nexport const a = 1;\n',
    '/**\n * @deprecated\n */\nexport const a = 1;\n',
    '/**\n */\nexport const a = 1;\n',
  ],
  invalid: [
    {
      code: '/**\n * One line.\n */\nexport const a = 1;\n',
      errors: [{ messageId: 'collapse', line: 1 }],
    },
    {
      code: '/**\n *\n * One line.\n *\n */\nexport const a = 1;\n',
      errors: [{ messageId: 'collapse', line: 1 }],
    },
    {
      code: '  /**\n   * Indented one line.\n   */\n  export const a = 1;\n',
      errors: [{ messageId: 'collapse', line: 1 }],
    },
  ],
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

const lintTemporaryFile = (relativeDir: string, source: string, extension = '.ts') => {
  const probePath = resolve(
    REPO_ROOT,
    relativeDir,
    `__comment_probe_${process.pid}_${randomUUID().slice(0, 8)}${extension}`,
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

describe('comment lint rules CLI integration', () => {
  it('flags >2 consecutive line comments in .ts files', () => {
    const result = lintTemporaryFile(
      'apps/main/app/utils',
      '// line 1\n// line 2\n// line 3\nexport const probeValue = 1;\n',
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(max-comment-lines)');
  });

  it('flags multi-line single-prose JSDoc in .vue <script setup>', () => {
    const result = lintTemporaryFile(
      'apps/main/app/utils',
      '<script setup lang="ts">\n/**\n * Single prose line.\n */\nexport const probeValue = 1;\n</script>\n<template><div /></template>\n',
      '.vue',
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(single-line-jsdoc)');
  });

  it('flags FIXME/XXX markers while allowing structured TODO(owner, trigger)', () => {
    const bad = lintTemporaryFile(
      'apps/main/app/utils',
      '// FIXME: remove later\nexport const probeValue = 1;\n',
    );
    expect(bad.status).not.toBe(0);
    expect(bad.output).toContain('eslint(no-warning-comments)');

    const good = lintTemporaryFile(
      'apps/main/app/utils',
      '// TODO(MOE-45-phase4): remove transition rule\nexport const probeValue = 1;\n',
    );
    expect(good.status).toBe(0);
  });
});
