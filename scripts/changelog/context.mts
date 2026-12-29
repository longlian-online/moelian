export const DEFAULT_REPO_SLUG = 'longlian-online/moelian';

export interface ReleaseCommitEntry {
  shortSha: string;
  subject: string;
  prNumber: number | null;
  areas: Array<string>;
  tldr: string | null;
}

const CRLF_RE = /\r\n/g;
const PR_NUMBER_RE = /\(#(\d+)\)\s*$/;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const TLDR_HEADING_RE = /^##\s+TL;DR\s*$/m;
const NEXT_H2_RE = /^##\s+/m;
const RELEASE_CHORE_RE = /^chore\(release\):/;

const AREA_PREFIXES = [
  'apps/main',
  'apps/api',
  'apps/admin',
  'packages/contracts',
  'packages/db',
  'packages/upload-engine',
] as const;

const READER_RELEVANT_AREAS = new Set<string>(['apps/main', 'apps/api', 'packages/contracts']);

export const extractPrNumber = (subject: string): number | null => {
  const raw = PR_NUMBER_RE.exec(subject.trim())?.[1];
  if (raw === undefined) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) ? num : null;
};

export const classifyCommitAreas = (files: ReadonlyArray<string>): Array<string> => {
  const areas = new Set<string>();
  for (const raw of files) {
    const file = raw.trim();
    if (file.length === 0) continue;
    const matched = AREA_PREFIXES.find((prefix) => file.startsWith(`${prefix}/`));
    if (matched !== undefined) {
      areas.add(matched);
    } else {
      areas.add(file.startsWith('docs/') || file.endsWith('.md') ? 'docs' : 'ci/repo');
    }
  }
  return [...areas].toSorted();
};

export const extractPrTldr = (prBody: string): string | null => {
  const normalized = prBody.replace(CRLF_RE, '\n');
  const start = TLDR_HEADING_RE.exec(normalized);
  if (start === null) return null;

  const rest = normalized.slice(start.index + start[0].length);
  const next = NEXT_H2_RE.exec(rest);
  const section = next === null ? rest : rest.slice(0, next.index);

  const cleaned = section
    .replace(HTML_COMMENT_RE, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  return cleaned.length > 0 ? cleaned : null;
};

export const isReaderCandidateCommit = (entry: ReleaseCommitEntry): boolean =>
  !RELEASE_CHORE_RE.test(entry.subject) &&
  entry.areas.some((area) => READER_RELEVANT_AREAS.has(area));

const renderEntries = (
  entries: ReadonlyArray<ReleaseCommitEntry>,
  repoSlug: string,
  emptyLabel: string,
): Array<string> => {
  if (entries.length === 0) return [emptyLabel];
  return entries.flatMap((entry) => {
    const pr =
      entry.prNumber === null
        ? ''
        : `[#${entry.prNumber}](https://github.com/${repoSlug}/pull/${entry.prNumber}) `;
    const badge = entry.areas.length > 0 ? `[${entry.areas.join(', ')}] ` : '';
    const head = `- ${pr}\`${entry.shortSha}\` ${badge}${entry.subject}`;
    if (entry.tldr === null) return [head];
    return [head, ...entry.tldr.split('\n').map((line) => `  > ${line}`)];
  });
};

export const formatReleaseContextMarkdown = (options: {
  fromTag: string | null;
  toRef: string;
  currentVersion: string;
  repoSlug: string;
  commits: ReadonlyArray<ReleaseCommitEntry>;
}): string => {
  const range = options.fromTag === null ? options.toRef : `${options.fromTag}..${options.toRef}`;
  const candidates = options.commits.filter(isReaderCandidateCommit);
  const skipped = options.commits.filter((entry) => !isReaderCandidateCommit(entry));

  return `${[
    '# 主站发版变更素材（@moelian/main）',
    '',
    `- 提交区间：\`${range}\``,
    `- 当前 \`apps/main/package.json\` 版本：\`${options.currentVersion}\``,
    `- 区间提交总数：${options.commits.length}（重点关注 ${candidates.length} / 通常跳过 ${skipped.length}）`,
    '',
    '## 重点关注（涉及 apps/main、apps/api 或 packages/contracts）',
    '',
    ...renderEntries(candidates, options.repoSlug, '- （无候选提交）'),
    '',
    '## 通常跳过（仅 admin / docs / ci / 发版提交）',
    '',
    ...renderEntries(skipped, options.repoSlug, '- （无跳过提交）'),
  ].join('\n')}\n`;
};
