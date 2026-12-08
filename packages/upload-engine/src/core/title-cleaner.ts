import {
  ARCHIVE_ALLOWED_EXTS,
  NOVEL_SOURCE_EXTS,
  SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
  UPLOAD_LIMITS,
  UPLOAD_RAW_NAME_MAX_LENGTH,
} from '@moelian/contracts/common';
import type { SuggestedWorkMeta } from '@moelian/contracts/common';

import {
  CHAPTER_UNIT_CLASS,
  CHINESE_NUMERAL_CLASS,
  CJK_BACK_MATTER_SUFFIX_SOURCE,
  CJK_PART_WORD_SOURCE,
  CJK_SECTION_MARKER_TERMS,
  HYPHEN_NUMBER_SOURCE,
  TRAILING_HYPHEN_CHAPTER_PATTERN,
  TRAILING_STANDALONE_NUMBER_PATTERN,
  VOLUME_UNIT_CLASS,
} from './cjk-sort.ts';
import { extractFileExtension } from './key-layout.ts';

export const OS_JUNK_FILE_NAMES = ['.ds_store', 'thumbs.db', 'desktop.ini'] as const;
export const OS_JUNK_DIR_NAMES = ['__macosx'] as const;

const OS_JUNK_FILE_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_FILE_NAMES);
const OS_JUNK_DIR_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_DIR_NAMES);
const ARCHIVE_EXT_SET: ReadonlySet<string> = new Set(ARCHIVE_ALLOWED_EXTS);
const KNOWN_SOURCE_EXT_SET: ReadonlySet<string> = new Set([
  ...ARCHIVE_ALLOWED_EXTS,
  ...NOVEL_SOURCE_EXTS,
]);

export const DEFAULT_FALLBACK_TITLE = '未命名章节';
export const LINE_BREAK_PATTERN = /\r\n|\r/g;
const MAX_INFERRED_AUTHOR_CODE_POINTS = 32;

const GROUP_KEYWORD_PATTERN = /汉化|漢化|翻译|翻譯|工房|字幕组|字幕組|制作组|製作組/;
const GROUP_SUFFIX_PATTERN = /[组組社]$/;
const BUNDLE_RELEASE_SUFFIX_PATTERN =
  /[\s_-]*(?:(?:\d{6,8}|\d{4}[.-]\d{2}[.-]\d{2})[\s_-]*)?(?:发布包?|發佈包?)\s*$/;

const BRACKET_BLOCK_PATTERN = /\[([^[\]]+)\]|【([^【】]+)】|\(([^()]+)\)|（([^（）]+)）/g;

const SECTION_MARKER_ALTERNATION = CJK_SECTION_MARKER_TERMS.join('|');
const CONTENT_PROTECTION_PATTERN = new RegExp(
  `^(?:${SECTION_MARKER_ALTERNATION}|${CJK_PART_WORD_SOURCE}|完|\\d+)$`,
  'i',
);

const WORKFLOW_JUNK_WORDS = [
  '改待审',
  '改待審',
  '待审',
  '待審',
  '待校',
  '待嵌',
  '待修',
  '待发布',
  '待發佈',
  '初校',
  '一校',
  '二校',
  '三校',
  '终校',
  '終校',
  '已校',
  '已嵌',
  '已修',
  '未审',
  '未審',
  '重嵌',
  '返修',
  '嵌字',
  '修图',
  '修圖',
  '修嵌',
  '涂白',
  '塗白',
  '翻校',
  '校对',
  '校對',
  '润色',
  '潤色',
  '图源',
  '圖源',
  '扫图',
  '掃圖',
  '生肉',
  '熟肉',
  '发布版',
  '發佈版',
  '修正版',
  '修订版',
  '修訂版',
  '定稿',
  '最终版',
  '最終版',
  '自汉化',
  '自漢化',
  '试阅',
  '試閱',
  '机翻',
  '機翻',
  '精校',
  '无修',
  '無修',
  '高清版',
  '重制版',
  '重置版',
] as const;

const WORKFLOW_JUNK_WORD_SET: ReadonlySet<string> = new Set(WORKFLOW_JUNK_WORDS);
const WORKFLOW_JUNK_TOKEN_SPLIT_PATTERN = /[\s/\\,，+＋\-_·|]+/;
const EXPLICIT_AUTHOR_PATTERN = /^作者\s*[:：]\s*(\S.*)$/;
const CHAPTER_LIKE_BRACKET_PATTERN = new RegExp(
  `^(?:第\\s*)?(?:${HYPHEN_NUMBER_SOURCE}|\\d+(?:\\.\\d+)?|[${CHINESE_NUMERAL_CLASS}]+)\\s*[${VOLUME_UNIT_CLASS}${CHAPTER_UNIT_CLASS}]`,
);
const PURE_DIGITS_PATTERN = /^\d+$/;
const SEPARATORS_ONLY_PATTERN = /^[\s\-_/—·|]*$/;
const LEADING_SEPARATORS_PATTERN = /^[\s\-_/—·|]+/;
const TRAILING_SEPARATORS_PATTERN = /[\s\-_/—·|]+$/;
const MULTI_WHITESPACE_PATTERN = /\s+/g;

const CHAPTER_SUFFIX_PATTERN = new RegExp(
  `((?:(?:第\\s*)?(?:\\d+|[${CHINESE_NUMERAL_CLASS}]+)\\s*[${VOLUME_UNIT_CLASS}][\\s_-]*)?(?:第\\s*)?(?:${HYPHEN_NUMBER_SOURCE}|\\d+(?:\\.\\d+)?|[${CHINESE_NUMERAL_CLASS}]+)\\s*[${VOLUME_UNIT_CLASS}${CHAPTER_UNIT_CLASS}](?:\\s*(?:其\\s*(?:\\d+|[${CHINESE_NUMERAL_CLASS}]+)|[（(]\\s*(?:\\d+|${CJK_PART_WORD_SOURCE})\\s*[)）]|${CJK_PART_WORD_SOURCE}|${CJK_BACK_MATTER_SUFFIX_SOURCE}))?)\\s*$`,
);
const CONTENT_PREFIX_GUARD_PATTERN = new RegExp(
  `^(?:[（(【[]\\s*)?(?:${SECTION_MARKER_ALTERNATION})(?:\\s*[)）】\\]])?$`,
  'i',
);

export interface ParseReleaseNameOptions {
  readonly fallbackGroup?: string;
  readonly fallbackAuthor?: string;
  readonly fallbackWorkTitle?: string;
}

export interface CleanedReleaseInfo {
  readonly cleanTitle: string;
  readonly chapterTitle: string;
  readonly suggestedMeta: SuggestedWorkMeta;
}

export const truncateSafe = (value: string, maxLength: number): string => {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  let output = '';
  for (const ch of trimmed) {
    if (output.length + ch.length > maxLength) {
      break;
    }
    output += ch;
  }
  return output.trim();
};

const stripAllowedExtension = (fileName: string, allowedExts: ReadonlySet<string>): string => {
  const ext = extractFileExtension(fileName);
  if (ext.length > 0 && allowedExts.has(ext) && fileName.length > ext.length + 1) {
    return fileName.slice(0, -(ext.length + 1));
  }
  return fileName;
};

const countCodePoints = (value: string): number => {
  let count = 0;
  for (const _ch of value) {
    count += 1;
  }
  return count;
};

const isGroupName = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (GROUP_KEYWORD_PATTERN.test(trimmed)) {
    return true;
  }
  return countCodePoints(trimmed) >= 3 && GROUP_SUFFIX_PATTERN.test(trimmed);
};

const isWorkflowJunkText = (text: string): boolean => {
  const tokens = text
    .trim()
    .split(WORKFLOW_JUNK_TOKEN_SPLIT_PATTERN)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return false;
  }
  return tokens.every((token) => WORKFLOW_JUNK_WORD_SET.has(token));
};

const collapseAndTrimSeparators = (value: string): string =>
  value
    .replace(MULTI_WHITESPACE_PATTERN, ' ')
    .replace(LEADING_SEPARATORS_PATTERN, '')
    .replace(TRAILING_SEPARATORS_PATTERN, '')
    .trim();

const stripEdgeWorkflowWords = (value: string): string => {
  const tokens = value.split(MULTI_WHITESPACE_PATTERN).filter((token) => token.length > 0);
  let start = 0;
  let end = tokens.length;

  while (start < end) {
    const token = tokens[start];
    if (token !== undefined && WORKFLOW_JUNK_WORD_SET.has(token)) {
      start += 1;
    } else {
      break;
    }
  }
  while (end > start) {
    const token = tokens[end - 1];
    if (token !== undefined && WORKFLOW_JUNK_WORD_SET.has(token)) {
      end -= 1;
    } else {
      break;
    }
  }

  return tokens.slice(start, end).join(' ');
};

const trySplitTrailingToken = (
  cleanTitle: string,
  suffix: string,
  suffixStart: number,
): { readonly workTitle?: string; readonly chapterTitle: string } | null => {
  const candidateWork = collapseAndTrimSeparators(cleanTitle.slice(0, suffixStart));
  if (candidateWork.length > 0 && !CONTENT_PREFIX_GUARD_PATTERN.test(candidateWork)) {
    return { workTitle: candidateWork, chapterTitle: suffix };
  }
  return null;
};

const splitWorkAndChapter = (
  cleanTitle: string,
): { readonly workTitle?: string; readonly chapterTitle: string } => {
  const explicitMatch = CHAPTER_SUFFIX_PATTERN.exec(cleanTitle);
  if (explicitMatch?.[1] !== undefined) {
    return (
      trySplitTrailingToken(cleanTitle, explicitMatch[1].trim(), explicitMatch.index) ?? {
        chapterTitle: cleanTitle,
      }
    );
  }

  const hyphenMatch = TRAILING_HYPHEN_CHAPTER_PATTERN.exec(cleanTitle);
  if (hyphenMatch?.[1] !== undefined && hyphenMatch[2] !== undefined) {
    const hyphenToken = `${hyphenMatch[1]}-${hyphenMatch[2]}`;
    const suffixStart = cleanTitle.length - hyphenMatch[0].length;
    return (
      trySplitTrailingToken(cleanTitle, hyphenToken, suffixStart) ?? { chapterTitle: cleanTitle }
    );
  }

  const numberMatch = TRAILING_STANDALONE_NUMBER_PATTERN.exec(cleanTitle);
  if (numberMatch?.[1] !== undefined) {
    const numberToken = numberMatch[1];
    const suffixStart = cleanTitle.length - numberMatch[0].length;
    return (
      trySplitTrailingToken(cleanTitle, numberToken, suffixStart) ?? { chapterTitle: cleanTitle }
    );
  }

  return { chapterTitle: cleanTitle };
};

const assignMetaField = (
  target: SuggestedWorkMeta,
  key: keyof SuggestedWorkMeta,
  value: string | undefined,
  maxLength: number,
): void => {
  if (value === undefined) {
    return;
  }
  const truncated = truncateSafe(value, maxLength);
  if (truncated.length > 0) {
    target[key] = truncated;
  }
};

export const normalizeUnicodeName = (raw: string): string => raw.normalize('NFC');

export const isOsJunkFileName = (fileName: string): boolean => {
  const normalized = normalizeUnicodeName(fileName).trim().toLowerCase();
  if (normalized.length === 0) {
    return false;
  }
  return normalized.startsWith('._') || OS_JUNK_FILE_NAME_SET.has(normalized);
};

export const isOsJunkPath = (relativePath: string): boolean => {
  const segments = normalizeUnicodeName(relativePath)
    .replaceAll('\\', '/')
    .split('/')
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return false;
  }
  for (const segment of segments) {
    if (OS_JUNK_DIR_NAME_SET.has(segment.trim().toLowerCase())) {
      return true;
    }
  }
  const lastSegment = segments.at(-1);
  return lastSegment !== undefined && isOsJunkFileName(lastSegment);
};

interface BracketSpan {
  readonly start: number;
  readonly end: number;
  readonly inner: string;
  readonly isSquare: boolean;
}

const extractBracketedMetadata = (
  withoutExt: string,
): {
  readonly extractedGroup?: string;
  readonly extractedAuthor?: string;
  readonly remainingText: string;
  readonly hasBrackets: boolean;
} => {
  const spans: Array<BracketSpan> = [];
  for (const match of withoutExt.matchAll(BRACKET_BLOCK_PATTERN)) {
    const start = match.index;
    const end = start + match[0].length;
    const squareInner = match[1] ?? match[2];
    const roundInner = match[3] ?? match[4];
    const rawInner = squareInner ?? roundInner ?? '';
    spans.push({
      start,
      end,
      inner: rawInner.trim(),
      isSquare: squareInner !== undefined,
    });
  }

  let extractedGroup: string | undefined;
  let extractedAuthor: string | undefined;
  const stripSpanIndices = new Set<number>();
  let lastGroupSpanIndex = -1;

  for (let index = 0; index < spans.length; index += 1) {
    const span = spans[index];
    if (span === undefined || span.inner.length === 0) {
      continue;
    }

    if (CONTENT_PROTECTION_PATTERN.test(span.inner)) {
      continue;
    }

    if (isWorkflowJunkText(span.inner)) {
      stripSpanIndices.add(index);
      continue;
    }

    const authorMatch = EXPLICIT_AUTHOR_PATTERN.exec(span.inner);
    if (authorMatch?.[1] !== undefined) {
      const candidateAuthor = authorMatch[1].trim();
      if (candidateAuthor.length > 0 && extractedAuthor === undefined) {
        extractedAuthor = candidateAuthor;
      }
      stripSpanIndices.add(index);
      continue;
    }

    if (isGroupName(span.inner)) {
      extractedGroup ??= span.inner;
      stripSpanIndices.add(index);
      lastGroupSpanIndex = index;
      continue;
    }

    const prevGroupSpan = lastGroupSpanIndex >= 0 ? spans[lastGroupSpanIndex] : undefined;
    const followsGroupImmediately =
      prevGroupSpan !== undefined &&
      SEPARATORS_ONLY_PATTERN.test(withoutExt.slice(prevGroupSpan.end, span.start));

    if (
      span.isSquare &&
      followsGroupImmediately &&
      extractedAuthor === undefined &&
      countCodePoints(span.inner) <= MAX_INFERRED_AUTHOR_CODE_POINTS &&
      !CHAPTER_LIKE_BRACKET_PATTERN.test(span.inner) &&
      !PURE_DIGITS_PATTERN.test(span.inner)
    ) {
      const remainingAfter = collapseAndTrimSeparators(withoutExt.slice(span.end));
      if (remainingAfter.length > 0 && !isWorkflowJunkText(remainingAfter)) {
        extractedAuthor = span.inner;
        stripSpanIndices.add(index);
      }
    }
  }

  let rebuilt = '';
  let cursor = 0;
  for (let index = 0; index < spans.length; index += 1) {
    if (!stripSpanIndices.has(index)) {
      continue;
    }
    const span = spans[index];
    if (span === undefined) {
      continue;
    }
    rebuilt += withoutExt.slice(cursor, span.start);
    rebuilt += ' ';
    cursor = span.end;
  }
  rebuilt += withoutExt.slice(cursor);

  const afterBrackets = collapseAndTrimSeparators(rebuilt);
  const remainingText = collapseAndTrimSeparators(stripEdgeWorkflowWords(afterBrackets));
  return {
    extractedGroup,
    extractedAuthor,
    remainingText,
    hasBrackets: spans.length > 0,
  };
};

export const parseBundleMeta = (bundleFileName: string): SuggestedWorkMeta => {
  const baseName =
    normalizeUnicodeName(bundleFileName)
      .replaceAll('\\', '/')
      .split('/')
      .findLast((segment) => segment.length > 0)
      ?.trim() ?? '';
  if (baseName.length === 0) {
    return {};
  }

  const suggestedMeta: SuggestedWorkMeta = {};
  assignMetaField(suggestedMeta, 'rawSourceName', baseName, UPLOAD_RAW_NAME_MAX_LENGTH);

  const withoutArchiveExt = stripAllowedExtension(baseName, ARCHIVE_EXT_SET);
  const withoutReleaseSuffix = collapseAndTrimSeparators(
    withoutArchiveExt.replace(BUNDLE_RELEASE_SUFFIX_PATTERN, ''),
  );
  if (withoutReleaseSuffix.length === 0) {
    return suggestedMeta;
  }

  const parsedBrackets = extractBracketedMetadata(withoutReleaseSuffix);
  if (parsedBrackets.hasBrackets) {
    const remainingSplit =
      parsedBrackets.remainingText.length > 0
        ? splitWorkAndChapter(parsedBrackets.remainingText)
        : undefined;
    const candidateWorkTitle =
      remainingSplit?.workTitle ??
      (parsedBrackets.remainingText.length > 0 && !isGroupName(parsedBrackets.remainingText)
        ? parsedBrackets.remainingText
        : undefined);
    const resolvedGroup =
      parsedBrackets.extractedGroup ??
      (parsedBrackets.remainingText.length > 0 && isGroupName(parsedBrackets.remainingText)
        ? parsedBrackets.remainingText
        : undefined);

    assignMetaField(
      suggestedMeta,
      'workTitle',
      candidateWorkTitle,
      SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
    );
    assignMetaField(
      suggestedMeta,
      'author',
      parsedBrackets.extractedAuthor,
      SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
    );
    assignMetaField(suggestedMeta, 'group', resolvedGroup, SUGGESTED_WORK_META_TEXT_MAX_LENGTH);
    return suggestedMeta;
  }

  if (isGroupName(withoutReleaseSuffix)) {
    assignMetaField(
      suggestedMeta,
      'group',
      withoutReleaseSuffix,
      SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
    );
  } else {
    assignMetaField(
      suggestedMeta,
      'workTitle',
      withoutReleaseSuffix,
      SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
    );
  }
  return suggestedMeta;
};

export const parseReleaseName = (
  rawName: string,
  options?: ParseReleaseNameOptions,
): CleanedReleaseInfo => {
  const normalizedRaw = normalizeUnicodeName(rawName).trim();
  const withoutExt = stripAllowedExtension(normalizedRaw, KNOWN_SOURCE_EXT_SET).trim();

  const { extractedGroup, extractedAuthor, remainingText } = extractBracketedMetadata(withoutExt);

  const resolvedClean =
    remainingText.length > 0
      ? remainingText
      : withoutExt.length > 0
        ? withoutExt
        : DEFAULT_FALLBACK_TITLE;

  const cleanTitle = truncateSafe(resolvedClean, UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH);
  const split = splitWorkAndChapter(cleanTitle);
  const chapterTitle = truncateSafe(
    split.chapterTitle.length > 0 ? split.chapterTitle : cleanTitle,
    UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH,
  );

  const fallbackWorkTitle =
    options?.fallbackWorkTitle !== undefined
      ? normalizeUnicodeName(options.fallbackWorkTitle).trim()
      : undefined;
  const fallbackAuthor =
    options?.fallbackAuthor !== undefined
      ? normalizeUnicodeName(options.fallbackAuthor).trim()
      : undefined;
  const fallbackGroup =
    options?.fallbackGroup !== undefined
      ? normalizeUnicodeName(options.fallbackGroup).trim()
      : undefined;
  const nonEmptyFallbackWorkTitle =
    fallbackWorkTitle !== undefined && fallbackWorkTitle.length > 0 ? fallbackWorkTitle : undefined;
  const nonEmptyFallbackAuthor =
    fallbackAuthor !== undefined && fallbackAuthor.length > 0 ? fallbackAuthor : undefined;
  const nonEmptyFallbackGroup =
    fallbackGroup !== undefined && fallbackGroup.length > 0 ? fallbackGroup : undefined;

  const suggestedMeta: SuggestedWorkMeta = {};
  assignMetaField(
    suggestedMeta,
    'workTitle',
    split.workTitle ?? nonEmptyFallbackWorkTitle,
    SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
  );
  assignMetaField(
    suggestedMeta,
    'author',
    extractedAuthor ?? nonEmptyFallbackAuthor,
    SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
  );
  assignMetaField(
    suggestedMeta,
    'group',
    extractedGroup ?? nonEmptyFallbackGroup,
    SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
  );
  assignMetaField(suggestedMeta, 'rawSourceName', normalizedRaw, UPLOAD_RAW_NAME_MAX_LENGTH);

  return {
    cleanTitle,
    chapterTitle,
    suggestedMeta,
  };
};

export const cleanWorkflowTitle = (rawName: string): string => parseReleaseName(rawName).cleanTitle;
