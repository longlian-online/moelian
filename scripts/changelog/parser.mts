import { parseSemVer } from './semver.mts';

export const MAIN_CHANGELOG_TITLE = '# @moelian/main';
export const ALLOWED_CHANGE_SECTIONS = ['Major Changes', 'Minor Changes', 'Patch Changes'] as const;

type ChangeSectionName = (typeof ALLOWED_CHANGE_SECTIONS)[number];

interface ChangelogSection {
  name: ChangeSectionName;
  items: Array<string>;
}

interface ChangelogRelease {
  version: string;
  line: number;
  sections: Array<ChangelogSection>;
  body: string;
}

interface ChangelogValidationResult {
  valid: boolean;
  releases: Array<ChangelogRelease>;
  errors: Array<string>;
}

interface ReleaseCompareContext {
  repoSlug: string;
  currentTag: string;
  previousTag: string | null;
}

const LEADING_BOM_RE = /^\uFEFF/;
const CRLF_RE = /\r\n/g;
const HEADING_RE = /^(#{1,6})[ \t]+(\S.*)$/;
const LIST_ITEM_RE = /^- (.+)$/;
const INDENTED_LINE_RE = /^ {2,}\S/;
const ALLOWED_SECTION_SET = new Set<string>(ALLOWED_CHANGE_SECTIONS);
const ALLOWED_SECTION_LABEL = ALLOWED_CHANGE_SECTIONS.join(' / ');

const isAllowedSection = (value: string): value is ChangeSectionName =>
  ALLOWED_SECTION_SET.has(value);

export const parseMainChangelog = (rawContent: string): ChangelogValidationResult => {
  const lines = rawContent.replace(LEADING_BOM_RE, '').replace(CRLF_RE, '\n').split('\n');
  const errors: Array<string> = [];
  const releases: Array<ChangelogRelease> = [];
  const seenVersions = new Set<string>();

  let hasTitle = false;
  let release: {
    version: string;
    line: number;
    sections: Array<ChangelogSection>;
    seenSections: Set<string>;
    rawLines: Array<string>;
  } | null = null;
  let section: ChangelogSection | null = null;

  const flushSection = (): void => {
    if (section === null || release === null) return;
    if (section.items.length === 0) {
      errors.push(`版本 ${release.version} 的分组 "### ${section.name}" 至少需要包含一条变更记录`);
    }
    release.sections.push(section);
    section = null;
  };

  const flushRelease = (): void => {
    flushSection();
    if (release === null) return;
    if (release.sections.length === 0) {
      errors.push(
        `第 ${release.line} 行：版本 ${release.version} 缺少合法变更分组（${ALLOWED_SECTION_LABEL}）`,
      );
    }
    releases.push({
      version: release.version,
      line: release.line,
      sections: release.sections,
      body: release.rawLines.join('\n').trim(),
    });
    release = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!hasTitle) {
      if (trimmed.length === 0) continue;
      if (line !== MAIN_CHANGELOG_TITLE) {
        errors.push(`第 ${lineNo} 行：首行标题必须为 "${MAIN_CHANGELOG_TITLE}"`);
      }
      hasTitle = true;
      continue;
    }

    if (trimmed.length === 0) {
      release?.rawLines.push('');
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading !== null) {
      const hashes = heading[1] ?? '';
      const text = (heading[2] ?? '').trim();

      if (hashes === '##') {
        flushRelease();
        if (text.startsWith('v') && parseSemVer(text.slice(1)) !== null) {
          errors.push(
            `第 ${lineNo} 行：版本标题 "${text}" 不应带 "v" 前缀，请写为 "## ${text.slice(1)}"`,
          );
        } else if (parseSemVer(text) === null) {
          errors.push(`第 ${lineNo} 行：非法 SemVer 版本标题 "## ${text}"`);
        } else {
          if (seenVersions.has(text)) errors.push(`第 ${lineNo} 行：存在重复版本节 "## ${text}"`);
          seenVersions.add(text);
          release = {
            version: text,
            line: lineNo,
            sections: [],
            seenSections: new Set(),
            rawLines: [],
          };
        }
      } else if (hashes === '###') {
        if (release === null) {
          errors.push(`第 ${lineNo} 行：分组标题 "### ${text}" 必须位于版本标题之下`);
        } else {
          flushSection();
          if (!isAllowedSection(text)) {
            errors.push(
              `第 ${lineNo} 行：版本 ${release.version} 包含未约定的分组 "### ${text}"（仅允许 ${ALLOWED_SECTION_LABEL}）`,
            );
          } else {
            if (release.seenSections.has(text)) {
              errors.push(`第 ${lineNo} 行：版本 ${release.version} 中存在重复分组 "### ${text}"`);
            }
            release.seenSections.add(text);
            section = { name: text, items: [] };
            release.rawLines.push(line);
          }
        }
      } else {
        errors.push(`第 ${lineNo} 行：不支持的标题层级 "${hashes} ${text}"`);
      }
      continue;
    }

    const listMatch = LIST_ITEM_RE.exec(line);
    if (listMatch !== null) {
      const itemText = (listMatch[1] ?? '').trim();
      if (release === null || section === null) {
        errors.push(`第 ${lineNo} 行：变更条目必须位于合法的 "### ..." 分组标题之下`);
      } else if (itemText.length === 0) {
        errors.push(`第 ${lineNo} 行：变更条目不能为空`);
      } else {
        section.items.push(itemText);
        release.rawLines.push(line);
      }
      continue;
    }

    if (
      INDENTED_LINE_RE.test(line) &&
      release !== null &&
      section !== null &&
      section.items.length > 0
    ) {
      const last = section.items.length - 1;
      section.items[last] = `${section.items[last] ?? ''}\n${line}`;
      release.rawLines.push(line);
      continue;
    }

    errors.push(`第 ${lineNo} 行：出现无法归属到分组列表的孤立文本 "${trimmed}"`);
  }

  flushRelease();
  if (!hasTitle) errors.push(`缺少顶层标题 "${MAIN_CHANGELOG_TITLE}"`);
  if (releases.length === 0) {
    errors.push('apps/main/CHANGELOG.md 至少需要包含一个版本节（如 "## 0.5.1"）');
  }

  return { valid: errors.length === 0, releases, errors };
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
    } else if (!result.releases.some((entry) => entry.version === expectedVersion)) {
      errors.push(
        `apps/main/CHANGELOG.md 缺少当前版本 ${expectedVersion} 的变更记录（请在顶部补充 "## ${expectedVersion}" 节）`,
      );
    } else if (result.releases[0]?.version !== expectedVersion) {
      errors.push(
        `apps/main/CHANGELOG.md 顶部最新版本为 ${result.releases[0]?.version ?? ''}，与期望版本 ${expectedVersion} 不一致（最新发版记录必须位于文件顶部）`,
      );
    }
  }

  return { valid: errors.length === 0, releases: result.releases, errors };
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
  if (release === undefined) throw new Error(`apps/main/CHANGELOG.md 中未找到版本 ${version}`);

  const suffix =
    compareContext?.previousTag !== undefined && compareContext.previousTag !== null
      ? `\n\n**Full Changelog**: https://github.com/${compareContext.repoSlug}/compare/${compareContext.previousTag}...${compareContext.currentTag}`
      : '';
  return `${release.body}${suffix}\n`;
};
