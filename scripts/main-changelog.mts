import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const MAIN_CHANGELOG_TITLE = '# @moelian/main';
export const ALLOWED_CHANGE_SECTIONS = ['Major Changes', 'Minor Changes', 'Patch Changes'] as const;
export const MAIN_TAG_PREFIX = 'main/v';
export const DEFAULT_REPO_SLUG = 'longlian-online/moelian';

export type ChangeSectionName = (typeof ALLOWED_CHANGE_SECTIONS)[number];

export interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string>;
}

export interface ChangelogSection {
  name: ChangeSectionName;
  items: Array<string>;
}

export interface ChangelogRelease {
  version: string;
  line: number;
  sections: Array<ChangelogSection>;
  body: string;
}

export interface ChangelogValidationResult {
  valid: boolean;
  releases: Array<ChangelogRelease>;
  errors: Array<string>;
}

export interface ReleaseCompareContext {
  repoSlug: string;
  currentTag: string;
  previousTag: string | null;
}

export interface ReleaseCommitEntry {
  sha: string;
  shortSha: string;
  subject: string;
  prNumber: number | null;
  areas: Array<string>;
  tldr: string | null;
}

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_CHANGELOG_PATH = resolve(REPO_ROOT, 'apps/main/CHANGELOG.md');
const DEFAULT_MAIN_PACKAGE_PATH = resolve(REPO_ROOT, 'apps/main/package.json');

const LEADING_BOM_RE = /^\uFEFF/;
const CRLF_RE = /\r\n/g;
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?$/i;
const NUMERIC_ID_RE = /^\d+$/;
const HEADING_RE = /^(#{1,6})[ \t]+(\S.*)$/;
const LIST_ITEM_RE = /^- (.+)$/;
const INDENTED_LINE_RE = /^ {2,}\S/;
const PR_NUMBER_RE = /\(#(\d+)\)\s*$/;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const TLDR_HEADING_RE = /^##\s+TL;DR\s*$/m;
const NEXT_H2_RE = /^##\s+/m;
const RELEASE_CHORE_RE = /^chore\(release\):/;

const ALLOWED_SECTION_SET = new Set<string>(ALLOWED_CHANGE_SECTIONS);
const READER_RELEVANT_AREAS = new Set<string>(['apps/main', 'apps/api', 'packages/contracts']);

const isAllowedChangeSection = (value: string): value is ChangeSectionName =>
  ALLOWED_SECTION_SET.has(value);

export const parseSemVer = (version: string): ParsedSemVer | null => {
  const match = SEMVER_RE.exec(version.trim());
  if (match === null) {
    return null;
  }

  const majorStr = match[1];
  const minorStr = match[2];
  const patchStr = match[3];
  const prereleaseStr = match[4];

  if (majorStr === undefined || minorStr === undefined || patchStr === undefined) {
    return null;
  }

  const prerelease =
    prereleaseStr !== undefined && prereleaseStr.length > 0 ? prereleaseStr.split('.') : [];
  if (prerelease.some((part) => part.length === 0)) {
    return null;
  }

  return {
    major: Number(majorStr),
    minor: Number(minorStr),
    patch: Number(patchStr),
    prerelease,
  };
};

export const compareSemVer = (left: string, right: string): number => {
  const a = parseSemVer(left);
  const b = parseSemVer(right);
  if (a === null || b === null) {
    throw new Error(`无法比较非法 SemVer 版本: ${left} vs ${right}`);
  }

  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const partA = a.prerelease[index];
    const partB = b.prerelease[index];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;

    const aIsNumeric = NUMERIC_ID_RE.test(partA);
    const bIsNumeric = NUMERIC_ID_RE.test(partB);
    if (aIsNumeric && bIsNumeric) {
      return Number(partA) - Number(partB);
    }
    if (aIsNumeric) return -1;
    if (bIsNumeric) return 1;
    return partA < partB ? -1 : 1;
  }

  return 0;
};

const parseMainTagVersion = (tag: string): string | null => {
  if (!tag.startsWith(MAIN_TAG_PREFIX)) {
    return null;
  }
  const version = tag.slice(MAIN_TAG_PREFIX.length);
  return parseSemVer(version) !== null ? version : null;
};

const selectHighestCandidateTag = (
  list: ReadonlyArray<{ tag: string; version: string; isStable: boolean }>,
): string | null => {
  const sorted = list.toSorted((left, right) => compareSemVer(right.version, left.version));
  return sorted[0]?.tag ?? null;
};

export const findPreviousMainTag = (
  tags: ReadonlyArray<string>,
  currentTag: string,
): string | null => {
  const currentVersion = parseMainTagVersion(currentTag);
  if (currentVersion === null) {
    return null;
  }

  const currentParsed = parseSemVer(currentVersion);
  const isCurrentStable = currentParsed?.prerelease.length === 0;

  const candidates: Array<{ tag: string; version: string; isStable: boolean }> = [];
  for (const tag of tags) {
    const version = parseMainTagVersion(tag);
    if (version === null) continue;
    if (compareSemVer(version, currentVersion) >= 0) continue;
    const parsed = parseSemVer(version);
    candidates.push({
      tag,
      version,
      isStable: parsed?.prerelease.length === 0,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  if (isCurrentStable) {
    const stableCandidates = candidates.filter((item) => item.isStable);
    if (stableCandidates.length > 0) {
      return selectHighestCandidateTag(stableCandidates);
    }
  }

  return selectHighestCandidateTag(candidates);
};

export const findLatestMainTag = (tags: ReadonlyArray<string>): string | null => {
  const parsed: Array<{ tag: string; version: string }> = [];
  for (const tag of tags) {
    const version = parseMainTagVersion(tag);
    if (version !== null) {
      parsed.push({ tag, version });
    }
  }
  const sorted = parsed.toSorted((left, right) => compareSemVer(right.version, left.version));
  return sorted[0]?.tag ?? null;
};

export const parseMainChangelog = (rawContent: string): ChangelogValidationResult => {
  const normalized = rawContent.replace(LEADING_BOM_RE, '').replace(CRLF_RE, '\n');
  const lines = normalized.split('\n');
  const errors: Array<string> = [];
  const releases: Array<ChangelogRelease> = [];
  const seenVersions = new Set<string>();

  let hasTitle = false;
  let currentRelease: {
    version: string;
    line: number;
    sections: Array<ChangelogSection>;
    seenSections: Set<string>;
    rawLines: Array<string>;
  } | null = null;
  let currentSection: ChangelogSection | null = null;

  const finalizeSection = (): void => {
    if (currentSection !== null && currentRelease !== null) {
      if (currentSection.items.length === 0) {
        errors.push(
          `版本 ${currentRelease.version} 的分组 "### ${currentSection.name}" 至少需要包含一条变更记录`,
        );
      }
      currentRelease.sections.push(currentSection);
      currentSection = null;
    }
  };

  const finalizeRelease = (): void => {
    finalizeSection();
    if (currentRelease !== null) {
      if (currentRelease.sections.length === 0) {
        errors.push(
          `第 ${currentRelease.line} 行：版本 ${currentRelease.version} 缺少合法变更分组（${ALLOWED_CHANGE_SECTIONS.join(' / ')}）`,
        );
      }
      releases.push({
        version: currentRelease.version,
        line: currentRelease.line,
        sections: currentRelease.sections,
        body: currentRelease.rawLines.join('\n').trim(),
      });
      currentRelease = null;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index] ?? '';
    const trimmed = line.trim();

    if (!hasTitle) {
      if (trimmed.length === 0) continue;
      if (line === MAIN_CHANGELOG_TITLE) {
        hasTitle = true;
      } else {
        errors.push(`第 ${lineNumber} 行：首行标题必须为 "${MAIN_CHANGELOG_TITLE}"`);
        hasTitle = true;
      }
      continue;
    }

    if (trimmed.length === 0) {
      if (currentRelease !== null) {
        currentRelease.rawLines.push('');
      }
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch !== null) {
      const hashes = headingMatch[1] ?? '';
      const headingText = (headingMatch[2] ?? '').trim();

      if (hashes === '##') {
        finalizeRelease();

        if (headingText.startsWith('v') && parseSemVer(headingText.slice(1)) !== null) {
          errors.push(
            `第 ${lineNumber} 行：版本标题 "${headingText}" 不应带 "v" 前缀，请写为 "## ${headingText.slice(1)}"`,
          );
          continue;
        }

        if (parseSemVer(headingText) === null) {
          errors.push(`第 ${lineNumber} 行：非法 SemVer 版本标题 "## ${headingText}"`);
          continue;
        }

        if (seenVersions.has(headingText)) {
          errors.push(`第 ${lineNumber} 行：存在重复版本节 "## ${headingText}"`);
        }
        seenVersions.add(headingText);

        currentRelease = {
          version: headingText,
          line: lineNumber,
          sections: [],
          seenSections: new Set<string>(),
          rawLines: [],
        };
        continue;
      }

      if (hashes === '###') {
        if (currentRelease === null) {
          errors.push(`第 ${lineNumber} 行：分组标题 "### ${headingText}" 必须位于版本标题之下`);
          continue;
        }

        finalizeSection();

        if (!isAllowedChangeSection(headingText)) {
          errors.push(
            `第 ${lineNumber} 行：版本 ${currentRelease.version} 包含未约定的分组 "### ${headingText}"（仅允许 ${ALLOWED_CHANGE_SECTIONS.join(' / ')}）`,
          );
          continue;
        }

        if (currentRelease.seenSections.has(headingText)) {
          errors.push(
            `第 ${lineNumber} 行：版本 ${currentRelease.version} 中存在重复分组 "### ${headingText}"`,
          );
        }
        currentRelease.seenSections.add(headingText);
        currentSection = { name: headingText, items: [] };
        currentRelease.rawLines.push(line);
        continue;
      }

      errors.push(`第 ${lineNumber} 行：不支持的标题层级 "${hashes} ${headingText}"`);
      continue;
    }

    const listMatch = LIST_ITEM_RE.exec(line);
    if (listMatch !== null) {
      const itemText = (listMatch[1] ?? '').trim();
      if (currentRelease === null || currentSection === null) {
        errors.push(`第 ${lineNumber} 行：变更条目必须位于合法的 "### ..." 分组标题之下`);
        continue;
      }
      if (itemText.length === 0) {
        errors.push(`第 ${lineNumber} 行：变更条目不能为空`);
        continue;
      }
      currentSection.items.push(itemText);
      currentRelease.rawLines.push(line);
      continue;
    }

    if (INDENTED_LINE_RE.test(line)) {
      if (currentRelease !== null && currentSection !== null && currentSection.items.length > 0) {
        const lastIndex = currentSection.items.length - 1;
        const previousItem = currentSection.items[lastIndex];
        if (previousItem !== undefined) {
          currentSection.items[lastIndex] = `${previousItem}\n${line}`;
        }
        currentRelease.rawLines.push(line);
        continue;
      }
    }

    errors.push(`第 ${lineNumber} 行：出现无法归属到分组列表的孤立文本 "${trimmed}"`);
  }

  finalizeRelease();

  if (!hasTitle) {
    errors.push(`缺少顶层标题 "${MAIN_CHANGELOG_TITLE}"`);
  }
  if (releases.length === 0) {
    errors.push('apps/main/CHANGELOG.md 至少需要包含一个版本节（如 "## 0.5.1"）');
  }

  return {
    valid: errors.length === 0,
    releases,
    errors,
  };
};

export const validateMainChangelog = (
  rawContent: string,
  expectedVersion?: string,
): ChangelogValidationResult => {
  const result = parseMainChangelog(rawContent);
  const errors = [...result.errors];

  if (expectedVersion !== undefined) {
    if (parseSemVer(expectedVersion) === null) {
      errors.push(`期望版本号 "${expectedVersion}" 不是合法 SemVer`);
    } else {
      const topRelease = result.releases[0];
      const matched = result.releases.find((entry) => entry.version === expectedVersion);

      if (matched === undefined) {
        errors.push(
          `apps/main/CHANGELOG.md 缺少当前版本 ${expectedVersion} 的变更记录（请在顶部补充 "## ${expectedVersion}" 节）`,
        );
      } else if (topRelease !== undefined && topRelease.version !== expectedVersion) {
        errors.push(
          `apps/main/CHANGELOG.md 顶部最新版本为 ${topRelease.version}，与期望版本 ${expectedVersion} 不一致（最新发版记录必须位于文件顶部）`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    releases: result.releases,
    errors,
  };
};

export const extractMainReleaseNotes = (
  rawContent: string,
  version: string,
  compareContext?: ReleaseCompareContext,
): string => {
  const parsed = parseMainChangelog(rawContent);
  if (!parsed.valid) {
    throw new Error(`apps/main/CHANGELOG.md 格式校验失败:\n- ${parsed.errors.join('\n- ')}`);
  }

  const release = parsed.releases.find((entry) => entry.version === version);
  if (release === undefined) {
    throw new Error(`apps/main/CHANGELOG.md 中未找到版本 ${version}`);
  }

  const parts = [release.body];
  if (compareContext !== undefined && compareContext.previousTag !== null) {
    parts.push(
      `**Full Changelog**: https://github.com/${compareContext.repoSlug}/compare/${compareContext.previousTag}...${compareContext.currentTag}`,
    );
  }

  return `${parts.join('\n\n')}\n`;
};

export const extractPrNumber = (subject: string): number | null => {
  const match = PR_NUMBER_RE.exec(subject.trim());
  if (match?.[1] === undefined) {
    return null;
  }
  const value = Number(match[1]);
  return Number.isSafeInteger(value) ? value : null;
};

export const classifyCommitAreas = (files: ReadonlyArray<string>): Array<string> => {
  const areas = new Set<string>();
  for (const rawFile of files) {
    const file = rawFile.trim();
    if (file.length === 0) continue;
    if (file.startsWith('apps/main/')) {
      areas.add('apps/main');
    } else if (file.startsWith('apps/api/')) {
      areas.add('apps/api');
    } else if (file.startsWith('apps/admin/')) {
      areas.add('apps/admin');
    } else if (file.startsWith('packages/contracts/')) {
      areas.add('packages/contracts');
    } else if (file.startsWith('packages/db/')) {
      areas.add('packages/db');
    } else if (file.startsWith('packages/upload-engine/')) {
      areas.add('packages/upload-engine');
    } else if (file.startsWith('docs/') || file.endsWith('.md')) {
      areas.add('docs');
    } else {
      areas.add('ci/repo');
    }
  }
  return [...areas].toSorted();
};

export const extractPrTldr = (prBody: string): string | null => {
  const normalized = prBody.replace(CRLF_RE, '\n');
  const startMatch = TLDR_HEADING_RE.exec(normalized);
  if (startMatch === null) {
    return null;
  }

  const afterHeading = normalized.slice(startMatch.index + startMatch[0].length);
  const nextHeadingMatch = NEXT_H2_RE.exec(afterHeading);
  const section =
    nextHeadingMatch === null ? afterHeading : afterHeading.slice(0, nextHeadingMatch.index);

  const cleaned = section
    .replace(HTML_COMMENT_RE, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  return cleaned.length > 0 ? cleaned : null;
};

const isReaderCandidateCommit = (entry: ReleaseCommitEntry): boolean => {
  if (RELEASE_CHORE_RE.test(entry.subject)) {
    return false;
  }
  return entry.areas.some((area) => READER_RELEVANT_AREAS.has(area));
};

export const formatReleaseContextMarkdown = (options: {
  fromTag: string | null;
  toRef: string;
  currentVersion: string;
  repoSlug: string;
  commits: ReadonlyArray<ReleaseCommitEntry>;
}): string => {
  const rangeLabel =
    options.fromTag === null ? options.toRef : `${options.fromTag}..${options.toRef}`;
  const candidates = options.commits.filter(isReaderCandidateCommit);
  const skipped = options.commits.filter((entry) => !isReaderCandidateCommit(entry));

  const lines: Array<string> = [
    '# 主站发版变更素材（@moelian/main）',
    '',
    `- 提交区间：\`${rangeLabel}\``,
    `- 当前 \`apps/main/package.json\` 版本：\`${options.currentVersion}\``,
    `- 区间提交总数：${options.commits.length}（重点关注 ${candidates.length} / 通常跳过 ${skipped.length}）`,
    '',
    '## 重点关注（涉及 apps/main、apps/api 或 packages/contracts）',
    '',
  ];

  const renderEntry = (entry: ReleaseCommitEntry): void => {
    const prLink =
      entry.prNumber === null
        ? ''
        : `[#${entry.prNumber}](https://github.com/${options.repoSlug}/pull/${entry.prNumber}) `;
    const areaBadge = entry.areas.length > 0 ? `[${entry.areas.join(', ')}] ` : '';
    lines.push(`- ${prLink}\`${entry.shortSha}\` ${areaBadge}${entry.subject}`);
    if (entry.tldr !== null) {
      for (const tldrLine of entry.tldr.split('\n')) {
        lines.push(`  > ${tldrLine}`);
      }
    }
  };

  if (candidates.length === 0) {
    lines.push('- （无候选提交）');
  } else {
    for (const entry of candidates) {
      renderEntry(entry);
    }
  }

  lines.push('', '## 通常跳过（仅 admin / docs / ci / 发版提交）', '');
  if (skipped.length === 0) {
    lines.push('- （无跳过提交）');
  } else {
    for (const entry of skipped) {
      renderEntry(entry);
    }
  }

  return `${lines.join('\n')}\n`;
};

const runGit = (args: ReadonlyArray<string>): { ok: boolean; stdout: string; stderr: string } => {
  const result = spawnSync('git', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};

const readMainPackageVersion = (): string => {
  const raw = readFileSync(DEFAULT_MAIN_PACKAGE_PATH, 'utf8');
  const parsed: unknown = JSON.parse(raw);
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
  if (!res.ok) {
    return [];
  }
  return res.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

const collectCommitsInRange = (
  fromTag: string | null,
  toRef: string,
  withPr: boolean,
): Array<ReleaseCommitEntry> => {
  const range = fromTag === null ? toRef : `${fromTag}..${toRef}`;
  const res = runGit(['log', '--no-merges', '--format=%x1e%H%x1f%h%x1f%s', '--name-only', range]);
  if (!res.ok) {
    throw new Error(`读取提交区间 ${range} 失败: ${res.stderr.trim()}`);
  }

  const entries: Array<ReleaseCommitEntry> = [];
  const rawRecords = res.stdout.split('\u001e').filter((chunk) => chunk.trim().length > 0);

  for (const record of rawRecords) {
    const recordLines = record.replace(CRLF_RE, '\n').split('\n');
    const header = recordLines[0] ?? '';
    const [sha = '', shortSha = '', subject = ''] = header.split('\u001f');
    if (sha.length === 0 || subject.length === 0) continue;

    const files = recordLines.slice(1).filter((line) => line.trim().length > 0);
    const areas = classifyCommitAreas(files);
    const prNumber = extractPrNumber(subject);

    entries.push({
      sha,
      shortSha,
      subject,
      prNumber,
      areas,
      tldr: null,
    });
  }

  if (withPr) {
    for (const entry of entries) {
      if (entry.prNumber === null || !isReaderCandidateCommit(entry)) continue;
      const prRes = spawnSync(
        'gh',
        ['pr', 'view', String(entry.prNumber), '--json', 'body', '--jq', '.body'],
        { cwd: REPO_ROOT, encoding: 'utf8' },
      );
      if (prRes.status === 0) {
        entry.tldr = extractPrTldr(prRes.stdout);
      }
    }
  }

  return entries;
};

const runCli = (argv: ReadonlyArray<string>): number => {
  const command = argv[0];
  const restArgs = argv.slice(1);

  if (command === 'check') {
    const { values } = parseArgs({
      args: restArgs,
      options: {
        version: { type: 'string' },
        file: { type: 'string' },
      },
      strict: true,
    });

    const filePath = values.file !== undefined ? resolve(values.file) : DEFAULT_CHANGELOG_PATH;
    const expectedVersion = values.version ?? readMainPackageVersion();
    const content = readFileSync(filePath, 'utf8');
    const result = validateMainChangelog(content, expectedVersion);

    if (!result.valid) {
      process.stderr.write(`✖ apps/main/CHANGELOG.md 校验失败：\n`);
      for (const error of result.errors) {
        process.stderr.write(`  - ${error}\n`);
      }
      return 1;
    }

    process.stdout.write(
      `✓ apps/main/CHANGELOG.md 校验通过（最新版本 ${expectedVersion}，共 ${result.releases.length} 条版本记录）\n`,
    );
    return 0;
  }

  if (command === 'extract') {
    const { values } = parseArgs({
      args: restArgs,
      options: {
        version: { type: 'string' },
        tag: { type: 'string' },
        repo: { type: 'string' },
        file: { type: 'string' },
        output: { type: 'string' },
      },
      strict: true,
    });

    const version = values.version ?? readMainPackageVersion();
    const currentTag = values.tag ?? `${MAIN_TAG_PREFIX}${version}`;
    const repoSlug = values.repo ?? DEFAULT_REPO_SLUG;
    const filePath = values.file !== undefined ? resolve(values.file) : DEFAULT_CHANGELOG_PATH;

    const mergedTags = listMainTags(currentTag);
    const allTags = mergedTags.length > 0 ? mergedTags : listMainTags();
    const previousTag = findPreviousMainTag(allTags, currentTag);

    const content = readFileSync(filePath, 'utf8');
    const notes = extractMainReleaseNotes(content, version, {
      repoSlug,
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
  }

  if (command === 'context') {
    const { values } = parseArgs({
      args: restArgs,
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
    const currentVersion = readMainPackageVersion();
    const repoSlug = values.repo ?? DEFAULT_REPO_SLUG;
    const commits = collectCommitsInRange(fromTag, toRef, values['with-pr']);

    process.stdout.write(
      formatReleaseContextMarkdown({
        fromTag,
        toRef,
        currentVersion,
        repoSlug,
        commits,
      }),
    );
    return 0;
  }

  process.stderr.write(
    [
      '用法: node scripts/main-changelog.mts <check|extract|context> [选项]',
      '  check   [--version <X.Y.Z>] [--file <path>]',
      '  extract [--version <X.Y.Z>] [--tag <main/vX.Y.Z>] [--repo <owner/repo>] [--output <path>]',
      '  context [--from <tag>] [--to <ref>] [--repo <owner/repo>] [--with-pr]',
      '',
    ].join('\n'),
  );
  return 1;
};

const isDirectExecution = (): boolean =>
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) ===
    resolve(dirname(fileURLToPath(import.meta.url)), 'main-changelog.mts');

if (isDirectExecution()) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`✖ ${message}\n`);
    process.exitCode = 1;
  }
}
