import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { maxCommentLines } from '../../lint/rules/max-comment-lines.mts';
import { singleLineJsdoc } from '../../lint/rules/single-line-jsdoc.mts';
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
    {
      code: '/**\n * Line 1.\n * Line 2.\n * Line 3.\n *\n * @param x Detail.\n */\nexport const a = (x: number) => x;\n',
      options: [{ allowMultilineJsdoc: true }],
    },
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
    {
      code: '// Line 1.\n// Line 2.\n// Line 3.\nexport const a = 1;\n',
      options: [{ allowMultilineJsdoc: true }],
      errors: [{ messageId: 'line', line: 1 }],
    },
    {
      code: '/*\n * Line 1.\n * Line 2.\n * Line 3.\n */\nexport const a = 1;\n',
      options: [{ allowMultilineJsdoc: true }],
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

const PROBE_DIR = 'tests/lint';

const lintTemporaryFile = (relativeDir: string, source: string, extension = '.ts') => {
  const probePath = resolve(
    REPO_ROOT,
    relativeDir,
    `__comment_probe_${process.pid}_${randomUUID().slice(0, 8)}${extension}`,
  );

  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('comment lint rules CLI integration', () => {
  it('flags >2 consecutive line comments in .ts files', () => {
    const result = lintTemporaryFile(
      PROBE_DIR,
      '// line 1\n// line 2\n// line 3\nexport const probeValue = 1;\n',
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(max-comment-lines)');
  });

  it('allows multi-line TSDoc in packages/upload-engine/src while keeping >2 line comments banned', () => {
    const allowedJsdoc = lintTemporaryFile(
      'packages/upload-engine/src/core',
      '/**\n * SDK summary.\n *\n * Detailed contract paragraph 1.\n * Detailed contract paragraph 2.\n *\n * @returns Constant value.\n */\nexport const probeValue = (): number => 1;\n',
    );
    expect(allowedJsdoc.status).toBe(0);

    const bannedLines = lintTemporaryFile(
      'packages/upload-engine/src/core',
      '// line 1\n// line 2\n// line 3\nexport const probeValue = 1;\n',
    );
    expect(bannedLines.status).not.toBe(0);
    expect(bannedLines.output).toContain('moelian(max-comment-lines)');
  });

  it('flags multi-line single-prose JSDoc in .vue <script setup>', () => {
    const result = lintTemporaryFile(
      PROBE_DIR,
      '<script setup lang="ts">\n/**\n * Single prose line.\n */\nexport const probeValue = 1;\n</script>\n<template><div /></template>\n',
      '.vue',
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(single-line-jsdoc)');
  });

  it('flags FIXME/XXX markers while allowing structured TODO(owner, trigger)', () => {
    const bad = lintTemporaryFile(
      PROBE_DIR,
      '// FIXME: remove later\nexport const probeValue = 1;\n',
    );
    expect(bad.status).not.toBe(0);
    expect(bad.output).toContain('eslint(no-warning-comments)');

    const good = lintTemporaryFile(
      PROBE_DIR,
      '// TODO(MOE-45-phase4): remove transition rule\nexport const probeValue = 1;\n',
    );
    expect(good.status).toBe(0);
  });
});
