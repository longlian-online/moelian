import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  classifyCommitAreas,
  DEFAULT_REPO_SLUG,
  extractPrNumber,
  extractPrTldr,
  formatReleaseContextMarkdown,
} from '../../scripts/changelog/context.mts';
import {
  ALLOWED_CHANGE_SECTIONS,
  extractMainReleaseNotes,
  MAIN_CHANGELOG_TITLE,
  parseMainChangelog,
  validateMainChangelog,
} from '../../scripts/changelog/parser.mts';
import {
  compareSemVer,
  findLatestMainTag,
  findPreviousMainTag,
  MAIN_TAG_PREFIX,
  parseSemVer,
} from '../../scripts/changelog/semver.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MAIN_CHANGELOG_SCRIPT = resolve(REPO_ROOT, 'scripts/main-changelog.mts');

const SAMPLE_CHANGELOG = [
  MAIN_CHANGELOG_TITLE,
  '',
  '## 0.5.1',
  '',
  '### Patch Changes',
  '',
  '- [#156](https://github.com/longlian-online/moelian/pull/156) `b1e00b5` - 优化漫画与小说书架首页首屏加载速度，并修复多处无障碍与文字对比度问题。',
  '- [#157](https://github.com/longlian-online/moelian/pull/157) `0a4c9a4` - 优化频道页标题与搜索摘要显示。',
  '',
  '## 0.5.0',
  '',
  '### Minor Changes',
  '',
  '- [#142](https://github.com/longlian-online/moelian/pull/142) `842812f` - 新增主站版本无感升级能力，切页时自动切换到最新构建。',
  '  支持保留当前阅读体验。',
  '',
  '### Patch Changes',
  '',
  '- [#145](https://github.com/longlian-online/moelian/pull/145) `257ac8a` - 注册与重置密码验证码改为后台异步发送，提交响应更快。',
  '',
].join('\n');

describe('SemVer 解析与前序主站 Tag 推导', () => {
  it('按 SemVer 2.0.0 规则解析与比较稳定版及预发布版', () => {
    expect(parseSemVer('0.5.1')).toEqual({ major: 0, minor: 5, patch: 1, prerelease: [] });
    expect(parseSemVer('0.6.0-rc.2')).toEqual({
      major: 0,
      minor: 6,
      patch: 0,
      prerelease: ['rc', '2'],
    });
    expect(parseSemVer('v0.5.1')).toBeNull();
    expect(parseSemVer('0.5.1-rc..1')).toBeNull();

    expect(compareSemVer('0.5.1', '0.5.0')).toBeGreaterThan(0);
    expect(compareSemVer('0.6.0', '0.6.0-rc.1')).toBeGreaterThan(0);
    expect(compareSemVer('0.6.0-rc.10', '0.6.0-rc.2')).toBeGreaterThan(0);
    expect(compareSemVer('0.6.0-beta.1', '0.6.0-alpha.9')).toBeGreaterThan(0);
  });

  it('为稳定版优先选择上一个稳定主站 Tag，为预发布版选择紧邻前序 Tag', () => {
    const tags = [
      'api/v0.4.2',
      'admin/v0.3.0',
      'v1.2.0',
      `${MAIN_TAG_PREFIX}0.4.0`,
      `${MAIN_TAG_PREFIX}0.5.0`,
      `${MAIN_TAG_PREFIX}0.5.1`,
      `${MAIN_TAG_PREFIX}0.6.0-rc.1`,
      `${MAIN_TAG_PREFIX}0.6.0-rc.2`,
      `${MAIN_TAG_PREFIX}0.6.0`,
    ];

    expect(findPreviousMainTag(tags, `${MAIN_TAG_PREFIX}0.6.0`)).toBe(`${MAIN_TAG_PREFIX}0.5.1`);
    expect(findPreviousMainTag(tags, `${MAIN_TAG_PREFIX}0.6.0-rc.2`)).toBe(
      `${MAIN_TAG_PREFIX}0.6.0-rc.1`,
    );
    expect(findPreviousMainTag(tags, `${MAIN_TAG_PREFIX}0.4.0`)).toBeNull();
    expect(findLatestMainTag(tags)).toBe(`${MAIN_TAG_PREFIX}0.6.0`);
  });
});

describe('parseMainChangelog 与 validateMainChangelog', () => {
  it('校验合法的 Changesets 风格变更日志（含 CRLF、UTF-8 BOM 与缩进续行）', () => {
    const crlfWithBom = `\uFEFF${SAMPLE_CHANGELOG.replace(/\n/g, '\r\n')}`;
    const result = validateMainChangelog(crlfWithBom, '0.5.1');

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.releases).toHaveLength(2);
    expect(result.releases[0]?.version).toBe('0.5.1');
    expect(result.releases[0]?.sections[0]?.name).toBe('Patch Changes');
    expect(result.releases[1]?.sections[0]?.items[0]).toContain('支持保留当前阅读体验。');
  });

  it('拦截缺失顶层标题、带 v 前缀版本、非法分组、空分组、重复版本与孤立文本', () => {
    const badContent = [
      '# Wrong Title',
      '',
      '## v0.5.1',
      '',
      '## 0.5.0',
      '',
      '孤立散文',
      '',
      '### Unknown Group',
      '',
      '- 条目',
      '',
      '### Minor Changes',
      '',
      '## 0.5.0',
      '',
      '### Patch Changes',
      '',
      '- 重复版本条目',
    ].join('\n');

    const result = parseMainChangelog(badContent);
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes(MAIN_CHANGELOG_TITLE))).toBe(true);
    expect(result.errors.some((error) => error.includes('不应带 "v" 前缀'))).toBe(true);
    expect(result.errors.some((error) => error.includes('孤立文本'))).toBe(true);
    expect(result.errors.some((error) => error.includes('未约定的分组'))).toBe(true);
    expect(result.errors.some((error) => error.includes('至少需要包含一条变更记录'))).toBe(true);
    expect(result.errors.some((error) => error.includes('重复版本节'))).toBe(true);
    expect(ALLOWED_CHANGE_SECTIONS).toEqual(['Major Changes', 'Minor Changes', 'Patch Changes']);
  });

  it('校验目标版本缺失或未处于顶部时失败', () => {
    const missing = validateMainChangelog(SAMPLE_CHANGELOG, '0.6.0');
    expect(missing.valid).toBe(false);
    expect(missing.errors[0]).toContain('缺少当前版本 0.6.0');

    const notOnTop = validateMainChangelog(SAMPLE_CHANGELOG, '0.5.0');
    expect(notOnTop.valid).toBe(false);
    expect(notOnTop.errors[0]).toContain('顶部最新版本为 0.5.1');
  });
});

describe('extractMainReleaseNotes 与采集格式化工具', () => {
  it('提取指定版本正文并在存在前序 Tag 时拼接 Full Changelog 链接', () => {
    const notes = extractMainReleaseNotes(SAMPLE_CHANGELOG, '0.5.1', {
      repoSlug: DEFAULT_REPO_SLUG,
      currentTag: 'main/v0.5.1',
      previousTag: 'main/v0.5.0',
    });

    expect(notes).toContain('### Patch Changes');
    expect(notes).not.toContain('## 0.5.1');
    expect(notes).not.toContain('## 0.5.0');
    expect(notes).toContain(
      '**Full Changelog**: https://github.com/longlian-online/moelian/compare/main/v0.5.0...main/v0.5.1',
    );
  });

  it('无前序 Tag 时仅输出版本正文', () => {
    const notes = extractMainReleaseNotes(SAMPLE_CHANGELOG, '0.5.0', {
      repoSlug: DEFAULT_REPO_SLUG,
      currentTag: 'main/v0.5.0',
      previousTag: null,
    });

    expect(notes).toContain('### Minor Changes');
    expect(notes).toContain('### Patch Changes');
    expect(notes).not.toContain('Full Changelog');
  });

  it('正确解析 PR 编号、TL;DR、工作区归类并分拣候选与跳过提交', () => {
    expect(extractPrNumber('upd(main): 优化书架首页性能 (#156)')).toBe(156);
    expect(extractPrNumber('chore: 无 PR 编号提交')).toBeNull();

    expect(
      classifyCommitAreas([
        'apps/main/app/app.vue',
        'packages/contracts/src/public/tags.ts',
        'docs/engineering/deployment.md',
        'apps/admin/src/main.tsx',
      ]),
    ).toEqual(['apps/admin', 'apps/main', 'docs', 'packages/contracts']);

    const tldr = extractPrTldr(
      [
        '## TL;DR',
        '',
        '<!-- 模板注释 -->',
        '- 优化书架首页首屏加载速度。',
        '- 修复无障碍与对比度问题。',
        '',
        '## 背景信息',
        '',
        '- 更多细节',
      ].join('\n'),
    );
    expect(tldr).toBe('- 优化书架首页首屏加载速度。\n- 修复无障碍与对比度问题。');

    const report = formatReleaseContextMarkdown({
      fromTag: 'main/v0.5.0',
      toRef: 'HEAD',
      currentVersion: '0.5.1',
      repoSlug: DEFAULT_REPO_SLUG,
      commits: [
        {
          shortSha: 'b1e00b5',
          subject: 'upd(main): 优化书架首页性能 (#156)',
          prNumber: 156,
          areas: ['apps/main', 'apps/api'],
          tldr,
        },
        {
          shortSha: '1110aab',
          subject: 'upd(admin): 优化后台视觉体验 (#161)',
          prNumber: 161,
          areas: ['apps/admin'],
          tldr: null,
        },
        {
          shortSha: 'fb47113',
          subject: 'chore(release): 更新 main 至 0.5.1 (#159)',
          prNumber: 159,
          areas: ['apps/main'],
          tldr: null,
        },
      ],
    });

    expect(report).toContain('`main/v0.5.0..HEAD`');
    expect(report).toContain('重点关注 1 / 通常跳过 2');
    expect(report).toContain('> - 优化书架首页首屏加载速度。');
    expect(report).toContain('upd(admin): 优化后台视觉体验 (#161)');
  });
});

describe('scripts/main-changelog.mts CLI', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    const dirs = tempDirs.splice(0);
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('check 与 extract 子命令按预期返回退出码并输出文件', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-main-changelog-'));
    tempDirs.push(dir);

    const changelogPath = join(dir, 'CHANGELOG.md');
    const outputPath = join(dir, 'release-notes.md');
    await writeFile(changelogPath, SAMPLE_CHANGELOG, 'utf8');

    const okCheck = spawnSync(
      process.execPath,
      [MAIN_CHANGELOG_SCRIPT, 'check', '--file', changelogPath, '--version', '0.5.1'],
      { encoding: 'utf8' },
    );
    expect(okCheck.status).toBe(0);
    expect(okCheck.stdout).toContain('校验通过');

    const badCheck = spawnSync(
      process.execPath,
      [MAIN_CHANGELOG_SCRIPT, 'check', '--file', changelogPath, '--version', '0.6.0'],
      { encoding: 'utf8' },
    );
    expect(badCheck.status).toBe(1);
    expect(badCheck.stderr).toContain('缺少当前版本 0.6.0');

    const extractRes = spawnSync(
      process.execPath,
      [
        MAIN_CHANGELOG_SCRIPT,
        'extract',
        '--file',
        changelogPath,
        '--version',
        '0.5.1',
        '--tag',
        'main/v0.5.1',
        '--output',
        outputPath,
      ],
      { encoding: 'utf8' },
    );
    expect(extractRes.status).toBe(0);
    const written = await readFile(outputPath, 'utf8');
    expect(written).toContain('### Patch Changes');
    expect(written).toContain('compare/main/v0.5.0...main/v0.5.1');
  });
});
