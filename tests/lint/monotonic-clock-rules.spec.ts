import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { preferMonotonicClock } from '../../lint/rules/prefer-monotonic-clock.mts';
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

ruleTester.run('prefer-monotonic-clock', preferMonotonicClock, {
  valid: [
    'const startedAt = performance.now();\nexport const elapsed = performance.now() - startedAt;\n',
    'const deadline = performance.now() + 60_000;\nexport const active = performance.now() < deadline;\n',
    'export const sentAt = Date.now();\n',
    'export const expiresSec = Math.floor(Date.now() / 1000) + 300;\n',
    'export const cutoff = new Date(Date.now() - 3_600_000);\n',
    'const DAY_MS = 86_400_000;\nexport const yesterday = new Date(Date.now() - 2 * DAY_MS);\n',
    'const EXPIRED_MS = 60_000;\nexport const pastTs = Date.now() - EXPIRED_MS;\n',
    'export const check = (savedAt: number, now = Date.now()) => now - savedAt < 1000;\n',
  ],
  invalid: [
    {
      code: 'const startedAt = Date.now();\nexport const elapsed = Date.now() - startedAt;\n',
      errors: [{ messageId: 'elapsedSubtraction', line: 2 }],
    },
    {
      code: 'const deadline = Date.now() + 60_000;\nexport const remain = deadline - Date.now();\n',
      errors: [{ messageId: 'elapsedSubtraction', line: 2 }],
    },
    {
      code: 'const t0 = Date.now();\nconst t1 = Date.now();\nexport const elapsed = t1 - t0;\n',
      errors: [{ messageId: 'elapsedSubtraction', line: 3 }],
    },
    {
      code: 'const deadline = Date.now() + 5000;\nwhile (Date.now() < deadline) {}\n',
      errors: [{ messageId: 'monotonicDeadline', line: 2 }],
    },
    {
      code: 'const cache = { expireAt: 0 };\ncache.expireAt = Date.now() + 300_000;\nexport const hit = Date.now() < cache.expireAt;\n',
      errors: [{ messageId: 'monotonicDeadline', line: 3 }],
    },
  ],
});

const PROBE_DIR = 'tests/lint';

const lintTemporaryFile = (source: string, extension = '.ts') => {
  const probePath = resolve(
    REPO_ROOT,
    PROBE_DIR,
    `__monotonic_clock_probe_${process.pid}_${randomUUID().slice(0, 8)}${extension}`,
  );

  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('prefer-monotonic-clock CLI integration', () => {
  it('拦截 .ts 中以 Date.now() 计算耗时与轮询截止时间', () => {
    const badSub = lintTemporaryFile(
      'const startedAt = Date.now();\nexport const elapsed = Date.now() - startedAt;\n',
    );
    expect(badSub.status).not.toBe(0);
    expect(badSub.output).toContain('moelian(prefer-monotonic-clock)');

    const badDeadline = lintTemporaryFile(
      'const deadline = Date.now() + 1000;\nexport const waiting = Date.now() < deadline;\n',
    );
    expect(badDeadline.status).not.toBe(0);
    expect(badDeadline.output).toContain('moelian(prefer-monotonic-clock)');
  });

  it('拦截 .vue <script setup> 中以 Date.now() 计算倒计时差值', () => {
    const badVue = lintTemporaryFile(
      '<script setup lang="ts">\nconst deadline = Date.now() + 60_000;\nexport const left = Math.ceil((deadline - Date.now()) / 1000);\n</script>\n<template><div /></template>\n',
      '.vue',
    );
    expect(badVue.status).not.toBe(0);
    expect(badVue.output).toContain('moelian(prefer-monotonic-clock)');
  });

  it('放行墙钟截断时间构造与 performance.now() 单调计时', () => {
    const good = lintTemporaryFile(
      'const startedAt = performance.now();\nexport const elapsed = Math.max(0, Math.round(performance.now() - startedAt));\nexport const cutoff = new Date(Date.now() - 3_600_000);\n',
    );
    expect(good.status).toBe(0);
  });
});
