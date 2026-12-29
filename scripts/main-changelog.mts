import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  classifyCommitAreas,
  DEFAULT_REPO_SLUG,
  extractPrNumber,
  extractPrTldr,
  formatReleaseContextMarkdown,
  isReaderCandidateCommit,
} from './changelog/context.mts';
import type { ReleaseCommitEntry } from './changelog/context.mts';
import { extractMainReleaseNotes, validateMainChangelog } from './changelog/parser.mts';
import { findLatestMainTag, findPreviousMainTag, MAIN_TAG_PREFIX } from './changelog/semver.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_CHANGELOG_PATH = resolve(REPO_ROOT, 'apps/main/CHANGELOG.md');
const DEFAULT_MAIN_PACKAGE_PATH = resolve(REPO_ROOT, 'apps/main/package.json');
const CRLF_RE = /\r\n/g;

const runGit = (args: ReadonlyArray<string>): { ok: boolean; stdout: string; stderr: string } => {
  const res = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  return { ok: res.status === 0, stdout: res.stdout, stderr: res.stderr };
};

const readChangelog = (fileArg?: string): string =>
  readFileSync(fileArg !== undefined ? resolve(fileArg) : DEFAULT_CHANGELOG_PATH, 'utf8');

const readMainVersion = (): string => {
  const parsed: unknown = JSON.parse(readFileSync(DEFAULT_MAIN_PACKAGE_PATH, 'utf8'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    typeof parsed.version !== 'string' ||
    parsed.version.trim().length === 0
  ) {
    throw new Error('apps/main/package.json 缺少有效的 version 字段');
  }
  return parsed.version.trim();
};

const listMainTags = (mergedTarget?: string): Array<string> => {
  const args =
    mergedTarget !== undefined
      ? ['tag', '--merged', mergedTarget, '--list', `${MAIN_TAG_PREFIX}*`]
      : ['tag', '--list', `${MAIN_TAG_PREFIX}*`];
  const res = runGit(args);
  return res.ok
    ? res.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    : [];
};

const collectCommits = (
  fromTag: string | null,
  toRef: string,
  withPr: boolean,
): Array<ReleaseCommitEntry> => {
  const range = fromTag === null ? toRef : `${fromTag}..${toRef}`;
  const res = runGit(['log', '--no-merges', '--format=%x1e%h%x1f%s', '--name-only', range]);
  if (!res.ok) throw new Error(`读取提交区间 ${range} 失败: ${res.stderr.trim()}`);

  const entries: Array<ReleaseCommitEntry> = [];
  for (const chunk of res.stdout.split('\u001e')) {
    if (chunk.trim().length === 0) continue;
    const [header = '', ...fileLines] = chunk.replace(CRLF_RE, '\n').split('\n');
    const [shortSha = '', subject = ''] = header.split('\u001f');
    if (shortSha.length === 0 || subject.length === 0) continue;

    entries.push({
      shortSha,
      subject,
      prNumber: extractPrNumber(subject),
      areas: classifyCommitAreas(fileLines),
      tldr: null,
    });
  }

  if (withPr) {
    for (const entry of entries) {
      if (entry.prNumber === null || !isReaderCandidateCommit(entry)) continue;
      const pr = spawnSync(
        'gh',
        ['pr', 'view', String(entry.prNumber), '--json', 'body', '--jq', '.body'],
        { cwd: REPO_ROOT, encoding: 'utf8' },
      );
      if (pr.status === 0) entry.tldr = extractPrTldr(pr.stdout);
    }
  }

  return entries;
};

const runCheck = (args: Array<string>): number => {
  const { values } = parseArgs({
    args,
    options: { version: { type: 'string' }, file: { type: 'string' } },
    strict: true,
  });
  const expectedVersion = values.version ?? readMainVersion();
  const result = validateMainChangelog(readChangelog(values.file), expectedVersion);

  if (!result.valid) {
    process.stderr.write(`✖ apps/main/CHANGELOG.md 校验失败：\n`);
    for (const error of result.errors) process.stderr.write(`  - ${error}\n`);
    return 1;
  }

  process.stdout.write(
    `✓ apps/main/CHANGELOG.md 校验通过（最新版本 ${expectedVersion}，共 ${result.releases.length} 条版本记录）\n`,
  );
  return 0;
};

const runExtract = (args: Array<string>): number => {
  const { values } = parseArgs({
    args,
    options: {
      version: { type: 'string' },
      tag: { type: 'string' },
      repo: { type: 'string' },
      file: { type: 'string' },
      output: { type: 'string' },
    },
    strict: true,
  });
  const version = values.version ?? readMainVersion();
  const currentTag = values.tag ?? `${MAIN_TAG_PREFIX}${version}`;
  const mergedTags = listMainTags(currentTag);
  const previousTag = findPreviousMainTag(
    mergedTags.length > 0 ? mergedTags : listMainTags(),
    currentTag,
  );
  const notes = extractMainReleaseNotes(readChangelog(values.file), version, {
    repoSlug: values.repo ?? DEFAULT_REPO_SLUG,
    currentTag,
    previousTag,
  });

  if (values.output !== undefined) {
    const outputPath = resolve(values.output);
    writeFileSync(outputPath, notes, 'utf8');
    process.stdout.write(`✓ 已导出 ${currentTag} 的 Release 说明至 ${outputPath}\n`);
  } else {
    process.stdout.write(notes);
  }
  return 0;
};

const runContext = (args: Array<string>): number => {
  const { values } = parseArgs({
    args,
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      repo: { type: 'string' },
      'with-pr': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const toRef = values.to ?? 'HEAD';
  const fromTag = values.from ?? findLatestMainTag(listMainTags(toRef));

  process.stdout.write(
    formatReleaseContextMarkdown({
      fromTag,
      toRef,
      currentVersion: readMainVersion(),
      repoSlug: values.repo ?? DEFAULT_REPO_SLUG,
      commits: collectCommits(fromTag, toRef, values['with-pr']),
    }),
  );
  return 0;
};

const [command, ...rest] = process.argv.slice(2);

try {
  if (command === 'check') {
    process.exitCode = runCheck(rest);
  } else if (command === 'extract') {
    process.exitCode = runExtract(rest);
  } else if (command === 'context') {
    process.exitCode = runContext(rest);
  } else {
    process.stderr.write(
      [
        '用法: node scripts/main-changelog.mts <check|extract|context> [选项]',
        '  check   [--version <X.Y.Z>] [--file <path>]',
        '  extract [--version <X.Y.Z>] [--tag <main/vX.Y.Z>] [--repo <owner/repo>] [--output <path>]',
        '  context [--from <tag>] [--to <ref>] [--repo <owner/repo>] [--with-pr]',
        '',
      ].join('\n'),
    );
    process.exitCode = 1;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`✖ ${message}\n`);
  process.exitCode = 1;
}
