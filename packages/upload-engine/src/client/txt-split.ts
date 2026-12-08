import { countNovelWords, UPLOAD_LIMITS } from '@moelian/contracts/common';

import {
  CHAPTER_UNIT_CLASS,
  CHINESE_NUMERAL_CLASS,
  CJK_SECTION_MARKER_TERMS,
  VOLUME_UNIT_CLASS,
} from '../core/cjk-sort.ts';
import { extractFileStem } from '../core/key-layout.ts';
import {
  cleanWorkflowTitle,
  DEFAULT_FALLBACK_TITLE,
  LINE_BREAK_PATTERN,
  normalizeUnicodeName,
  truncateSafe,
} from '../core/title-cleaner.ts';
import type { TxtSplitChapterPreview, TxtSplitPreview } from './types.ts';

const TXT_PREVIEW_SNIPPET_LENGTH = 80;
const WHITESPACE_STRIP_PATTERN = /\s+/g;
const ASCII_WORD_PATTERN = /^[a-z]+$/i;

const CJK_HEADING_MARKERS = CJK_SECTION_MARKER_TERMS.filter(
  (term) => !ASCII_WORD_PATTERN.test(term),
);

export const DEFAULT_TXT_SPLIT_REGEX_SOURCE = `^\\s*(?:第[0-9${CHINESE_NUMERAL_CLASS}]+[${CHAPTER_UNIT_CLASS}${VOLUME_UNIT_CLASS}]|(?:${CJK_HEADING_MARKERS.join('|')}|Chapter\\s+\\d+)).*$`;

interface TxtSplitChapter {
  readonly index: number;
  readonly title: string;
  readonly text: string;
  readonly charCount: number;
  readonly previewText: string;
}

export interface TxtSplitResult {
  readonly preview: TxtSplitPreview;
  readonly chapters: ReadonlyArray<TxtSplitChapter>;
}

export const clampChapterTitle = (title: string, fallback = DEFAULT_FALLBACK_TITLE): string => {
  const normalized = normalizeUnicodeName(title).trim();
  const base = normalized.length > 0 ? normalized : fallback;
  return truncateSafe(base, UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH) || fallback;
};

const makeSnippet = (text: string): string => {
  const singleLine = text.replace(WHITESPACE_STRIP_PATTERN, ' ').trim();
  if (singleLine.length <= TXT_PREVIEW_SNIPPET_LENGTH) {
    return singleLine;
  }
  return `${singleLine.slice(0, TXT_PREVIEW_SNIPPET_LENGTH)}…`;
};

const countTextWords = (text: string): number => countNovelWords([{ type: 'text', content: text }]);

const buildSingleTxtChapter = (
  text: string,
  sourceFileName: string,
  detectedEncoding: string,
  pattern: string,
): TxtSplitResult => {
  const title = clampChapterTitle(
    cleanWorkflowTitle(sourceFileName) || extractFileStem(sourceFileName),
  );
  const charCount = countTextWords(text);
  const previewText = makeSnippet(text);
  const chapter: TxtSplitChapter = {
    index: 0,
    title,
    text,
    charCount,
    previewText,
  };
  return {
    preview: {
      sourceFileName,
      detectedEncoding,
      pattern,
      isValidPattern: true,
      chapters: [{ index: 0, title, charCount, previewText }],
    },
    chapters: [chapter],
  };
};

export const splitTxtWithRegex = (
  rawText: string,
  sourceFileName: string,
  detectedEncoding: string,
  pattern: string,
): TxtSplitResult => {
  const normalizedText = rawText.replace(LINE_BREAK_PATTERN, '\n');
  if (pattern.trim().length === 0) {
    return buildSingleTxtChapter(normalizedText, sourceFileName, detectedEncoding, pattern);
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, 'gm');
  } catch (error: unknown) {
    const patternError = error instanceof Error ? error.message : '正则表达式语法错误';
    return {
      preview: {
        sourceFileName,
        detectedEncoding,
        pattern,
        isValidPattern: false,
        patternError,
        chapters: [],
      },
      chapters: [],
    };
  }

  const matches: Array<{ readonly index: number; readonly end: number; readonly heading: string }> =
    [];
  for (let match = regex.exec(normalizedText); match !== null; match = regex.exec(normalizedText)) {
    const heading = match[0].trim();
    if (heading.length > 0) {
      matches.push({
        index: match.index,
        end: match.index + match[0].length,
        heading,
      });
    }
    if (match[0].length === 0) {
      regex.lastIndex += 1;
    }
  }

  if (matches.length === 0) {
    return buildSingleTxtChapter(normalizedText, sourceFileName, detectedEncoding, pattern);
  }

  const chapters: Array<TxtSplitChapter> = [];
  const firstMatch = matches[0];
  if (firstMatch !== undefined && firstMatch.index > 0) {
    const prefaceBody = normalizedText.slice(0, firstMatch.index).trim();
    const prefaceCount = countTextWords(prefaceBody);
    if (prefaceCount > 0) {
      chapters.push({
        index: chapters.length,
        title: '序章',
        text: prefaceBody,
        charCount: prefaceCount,
        previewText: makeSnippet(prefaceBody),
      });
    }
  }

  for (let idx = 0; idx < matches.length; idx += 1) {
    const current = matches[idx];
    if (current === undefined) {
      continue;
    }
    const next = matches[idx + 1];
    const sliceEnd = next !== undefined ? next.index : normalizedText.length;
    const rawBody = normalizedText.slice(current.end, sliceEnd).trim();
    const effectiveBody = rawBody.length > 0 ? rawBody : current.heading;
    chapters.push({
      index: chapters.length,
      title: clampChapterTitle(current.heading),
      text: effectiveBody,
      charCount: countTextWords(effectiveBody),
      previewText: makeSnippet(effectiveBody),
    });
  }

  const previewChapters: Array<TxtSplitChapterPreview> = chapters.map((chapter) => ({
    index: chapter.index,
    title: chapter.title,
    charCount: chapter.charCount,
    previewText: chapter.previewText,
  }));

  return {
    preview: {
      sourceFileName,
      detectedEncoding,
      pattern,
      isValidPattern: true,
      chapters: previewChapters,
    },
    chapters,
  };
};
