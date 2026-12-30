/**
 * 单本长篇 TXT 正则分章与实时预览模块。
 * 负责默认中文章回正则、章节标题截断与按行首匹配切分正文及序章。
 */

import { countNovelWords, UPLOAD_LIMITS } from '@moelian/contracts/common';

import {
  DEFAULT_FALLBACK_TITLE,
  LINE_BREAK_PATTERN,
  normalizeUnicodeName,
  truncateSafe,
} from '../../core/file-names.ts';
import { extractFileStem } from '../../core/key-layout.ts';
import type { TxtSplitChapterPreview, TxtSplitPreview } from './types.ts';

const TXT_PREVIEW_SNIPPET_LENGTH = 80;
const WHITESPACE_STRIP_PATTERN = /\s+/g;

export const DEFAULT_TXT_SPLIT_REGEX_SOURCE =
  '^\\s*(?:第[0-9零〇○一二两兩三四五六七八九十百千万萬]+[话話章回集节節篇幕卷册冊部季]|(?:序章|楔子|引子|前言|序言|终章|終章|尾声|尾聲|完结篇|完結篇|最终章|最終章|后记|後記|附录|附錄|番外篇|番外|特典|特别篇|特別篇|Chapter\\s+\\d+)).*$';

interface TxtSplitChapter {
  index: number;
  title: string;
  text: string;
  charCount: number;
  previewText: string;
}

export interface TxtSplitResult {
  preview: TxtSplitPreview;
  chapters: Array<TxtSplitChapter>;
}

/** 将章节标题归一化 NFC、去首尾空白并按合同字数上限安全截断，空标题回退默认值。 */
export const clampChapterTitle = (title: string, fallback = DEFAULT_FALLBACK_TITLE): string => {
  const normalized = normalizeUnicodeName(title).trim();
  const base = normalized.length > 0 ? normalized : fallback;
  return truncateSafe(base, UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH) || fallback;
};

/** 压缩空白并截取正文前 80 字作为预检弹窗中的单行预览摘要。 */
const makeSnippet = (text: string): string => {
  const singleLine = text.replace(WHITESPACE_STRIP_PATTERN, ' ').trim();
  if (singleLine.length <= TXT_PREVIEW_SNIPPET_LENGTH) {
    return singleLine;
  }
  return `${singleLine.slice(0, TXT_PREVIEW_SNIPPET_LENGTH)}…`;
};

/** 复用合同层 countNovelWords 统计纯文本正文字数，保证前后端字数口径一致。 */
const countTextWords = (text: string): number => countNovelWords([{ type: 'text', content: text }]);

/** 未提供正则或未命中任何标题时，将整篇 TXT 组装为单个章节返回。 */
const buildSingleTxtChapter = (
  text: string,
  sourceFileName: string,
  detectedEncoding: string,
  pattern: string,
): TxtSplitResult => {
  const title = clampChapterTitle(extractFileStem(sourceFileName));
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

/**
 * 使用用户正则（gm 模式）将长篇 TXT 切分为多章，并同步返回轻量预览与完整正文列表。
 * 正则语法非法时不抛异常而标记 isValidPattern=false；首标题前若有非空内容则自动归为序章。
 */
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

  const matches: Array<{ index: number; end: number; heading: string }> = [];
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
