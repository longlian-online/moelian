import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ALLOWED_COMMIT_TYPES,
  formatCommitMsgError,
  MAX_COMMIT_SUBJECT_LENGTH,
  validateCommitMessage,
} from '../../scripts/commit-msg.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const COMMIT_MSG_SCRIPT = resolve(REPO_ROOT, 'scripts/commit-msg.mts');

describe('validateCommitMessage', () => {
  it('允许所有约定 type 的合法中文提交（含带/不带 scope、多行正文与 UTF-8 BOM）', () => {
    for (const type of ALLOWED_COMMIT_TYPES) {
      expect(validateCommitMessage(`${type}(阅读器): 调整交互逻辑`)).toEqual({ valid: true });
      expect(validateCommitMessage(`${type}: 补充说明`)).toEqual({ valid: true });
    }

    expect(
      validateCommitMessage('feat(dev): 补充跨平台校验\n\n这里是详细正文说明，可以超过五十字符。'),
    ).toEqual({ valid: true });

    expect(validateCommitMessage('\uFEFFfix(登录): 处理会话边界')).toEqual({ valid: true });
  });

  it('准确按字符长度校验 50 字符上限', () => {
    const exact50 = `feat(dx): ${'中'.repeat(MAX_COMMIT_SUBJECT_LENGTH)}`;
    const over50 = `feat(dx): ${'中'.repeat(MAX_COMMIT_SUBJECT_LENGTH + 1)}`;

    expect(validateCommitMessage(exact50)).toEqual({ valid: true });
    expect(validateCommitMessage(over50)).toEqual({ valid: false, reason: 'format' });
  });

  it('拒绝缺失中文主题、未知 type 或空主题的提交', () => {
    expect(validateCommitMessage('feat(dev): add cross-platform check')).toEqual({
      valid: false,
      reason: 'chinese',
    });
    expect(validateCommitMessage('build(deps): 更新依赖')).toEqual({
      valid: false,
      reason: 'format',
    });
    expect(validateCommitMessage('feat(dev):   ')).toEqual({
      valid: false,
      reason: 'format',
    });
    expect(validateCommitMessage('直接写中文但没有前缀')).toEqual({
      valid: false,
      reason: 'format',
    });
  });

  it('放行 Merge commit（不区分大小写）', () => {
    expect(validateCommitMessage("Merge branch 'main' into feat/dx")).toEqual({ valid: true });
    expect(validateCommitMessage('merge pull request #90 from longlian-online/feat/dx')).toEqual({
      valid: true,
    });
  });

  it('兼容 Windows CRLF 换行提交信息', () => {
    expect(validateCommitMessage('feat(阅读器): 增加双页阅读模式\r\n\r\n附带正文\r\n')).toEqual({
      valid: true,
    });
    expect(validateCommitMessage('fix(dev): missing chinese\r\n')).toEqual({
      valid: false,
      reason: 'chinese',
    });
  });

  it('格式化错误提示清晰区分格式错误与缺少中文', () => {
    expect(formatCommitMsgError('format')).toContain('格式不正确');
    expect(formatCommitMsgError('format')).toContain('50');
    expect(formatCommitMsgError('chinese')).toContain('主题必须使用中文');
  });
});

describe('scripts/commit-msg.mts CLI（LC_ALL=C 跨 locale 校验）', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    const dirs = tempDirs.splice(0);
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('在 LC_ALL=C 下正确放行合法中文提交并拦截纯英文主题', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-commit-msg-'));
    tempDirs.push(dir);

    const validFile = join(dir, 'COMMIT_EDITMSG_VALID');
    const invalidFile = join(dir, 'COMMIT_EDITMSG_INVALID');
    await Promise.all([
      writeFile(validFile, 'feat(dx): 优化跨平台提交钩子\r\n', 'utf8'),
      writeFile(invalidFile, 'feat(dx): english only subject\r\n', 'utf8'),
    ]);

    const localeEnv = { ...process.env, LC_ALL: 'C', LANG: 'C' };

    const validRes = spawnSync(process.execPath, [COMMIT_MSG_SCRIPT, validFile], {
      env: localeEnv,
      encoding: 'utf8',
    });
    expect(validRes.status).toBe(0);

    const invalidRes = spawnSync(process.execPath, [COMMIT_MSG_SCRIPT, invalidFile], {
      env: localeEnv,
      encoding: 'utf8',
    });
    expect(invalidRes.status).toBe(1);
    expect(invalidRes.stderr).toContain('主题必须使用中文');
  });
});
