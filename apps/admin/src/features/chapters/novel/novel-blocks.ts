import type { AdminChapterPreviewNovelBlock } from '@moelian/contracts/admin';
import type { NovelIndexBlock } from '@moelian/contracts/common';
import {
  extractFileStem,
  NOVEL_IMAGE_NAME_PATTERN,
  stripImageStyleSuffix,
} from '@moelian/contracts/common';
import { validateNovelIndexBlocks } from '@moelian/upload-engine/core';

export type NovelEditableBlock =
  | { id: string; type: 'text'; content: string }
  | {
      id: string;
      type: 'img';
      imageKey: string;
      previewUrl: string | null;
      width?: number;
      height?: number;
    };

export interface PreviewBlocksBuildResult {
  items: Array<NovelEditableBlock>;
  unresolvedImageCount: number;
}

export type NovelBlocksValidationResult =
  | {
      ok: true;
      blocks: Array<NovelIndexBlock>;
      wordCount: number;
      byteLength: number;
    }
  | { ok: false; message: string };

const PAPER_PARAGRAPH_SEPARATOR = '\n\n';
const CR_LINE_BREAK_RE = /\r\n?/g;

const resolveFallbackImageKey = (rawUrl: string): string | null => {
  try {
    const pathname = new URL(rawUrl, 'https://moelian.invalid').pathname;
    const lastSegment = pathname.split('/').findLast((segment) => segment.length > 0);
    if (lastSegment === undefined) {
      return null;
    }
    const decodedSegment = stripImageStyleSuffix(decodeURIComponent(lastSegment));
    const stem = extractFileStem(decodedSegment);
    return NOVEL_IMAGE_NAME_PATTERN.test(stem) ? stem : null;
  } catch {
    return null;
  }
};

export const buildEditableBlocksFromPreview = (
  blocks: Array<AdminChapterPreviewNovelBlock>,
  keyPrefix = 'preview',
): PreviewBlocksBuildResult => {
  const items: Array<NovelEditableBlock> = [];
  let unresolvedImageCount = 0;

  blocks.forEach((block, index) => {
    const id = `${keyPrefix}-${index}`;
    if (block.type === 'text') {
      items.push({ id, type: 'text', content: block.content });
      return;
    }
    const resolvedKey =
      block.imageKey !== undefined && NOVEL_IMAGE_NAME_PATTERN.test(block.imageKey)
        ? block.imageKey
        : resolveFallbackImageKey(block.url);
    if (resolvedKey === null) {
      unresolvedImageCount += 1;
      return;
    }
    const item: NovelEditableBlock = {
      id,
      type: 'img',
      imageKey: resolvedKey,
      previewUrl: block.url,
    };
    if (block.width !== undefined && block.height !== undefined) {
      item.width = block.width;
      item.height = block.height;
    }
    items.push(item);
  });

  return { items, unresolvedImageCount };
};

export const toNovelIndexBlocks = (items: Array<NovelEditableBlock>): Array<NovelIndexBlock> =>
  items.map((item) => {
    if (item.type === 'text') {
      return { type: 'text', content: item.content };
    }
    return item.width !== undefined && item.height !== undefined
      ? { type: 'img', url: item.imageKey, width: item.width, height: item.height }
      : { type: 'img', url: item.imageKey };
  });

export const validateEditableNovelBlocks = (
  items: Array<NovelEditableBlock>,
): NovelBlocksValidationResult => {
  const blocks = toNovelIndexBlocks(items);
  const availableImageStems = new Set(
    items.filter((item) => item.type === 'img').map((item) => item.imageKey),
  );
  const result = validateNovelIndexBlocks(blocks, availableImageStems);
  if (!result.valid) {
    return { ok: false, message: result.message };
  }
  return {
    ok: true,
    blocks: result.blocks,
    wordCount: result.wordCount,
    byteLength: result.byteLength,
  };
};

export const areEditableBlocksEqual = (
  left: Array<NovelEditableBlock>,
  right: Array<NovelEditableBlock>,
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || a.type !== b.type) {
      return false;
    }
    if (a.type === 'text' && b.type === 'text' && a.content !== b.content) {
      return false;
    }
    if (a.type === 'img' && b.type === 'img' && a.imageKey !== b.imageKey) {
      return false;
    }
  }
  return true;
};

export interface NovelPaperTextRunSegment {
  kind: 'text-run';
  key: string;
  ordinal: number;
  startIndex: number;
  endIndex: number;
  text: string;
  blockCount: number;
}

interface NovelPaperImageSegment {
  kind: 'image';
  key: string;
  itemIndex: number;
  imageKey: string;
  previewUrl: string | null;
  width?: number;
  height?: number;
}

export type NovelPaperSegment = NovelPaperTextRunSegment | NovelPaperImageSegment;

export const buildNovelPaperSegments = (
  items: Array<NovelEditableBlock>,
): Array<NovelPaperSegment> => {
  const segments: Array<NovelPaperSegment> = [];
  let runStart = -1;
  let runFirstId = '';
  let runContents: Array<string> = [];
  let textRunOrdinal = 0;

  const flushRun = (endIndex: number): void => {
    if (runStart < 0) {
      return;
    }
    textRunOrdinal += 1;
    segments.push({
      kind: 'text-run',
      key: `run-${runFirstId}`,
      ordinal: textRunOrdinal,
      startIndex: runStart,
      endIndex,
      text: runContents.join(PAPER_PARAGRAPH_SEPARATOR),
      blockCount: runContents.length,
    });
    runStart = -1;
    runFirstId = '';
    runContents = [];
  };

  items.forEach((item, index) => {
    if (item.type === 'text') {
      if (runStart < 0) {
        runStart = index;
        runFirstId = item.id;
      }
      runContents.push(item.content);
      return;
    }
    flushRun(index);
    const segment: NovelPaperImageSegment = {
      kind: 'image',
      key: `img-${item.id}`,
      itemIndex: index,
      imageKey: item.imageKey,
      previewUrl: item.previewUrl,
    };
    if (item.width !== undefined && item.height !== undefined) {
      segment.width = item.width;
      segment.height = item.height;
    }
    segments.push(segment);
  });

  flushRun(items.length);
  return segments;
};

/** 按行拆段并剔除空行，与导入管线同口径；全空时兜底留 1 个空段防止编辑区卸载。 */
export const parsePaperTextToParagraphs = (rawText: string): Array<string> => {
  const paragraphs: Array<string> = [];
  for (const line of rawText.replace(CR_LINE_BREAK_RE, '\n').split('\n')) {
    const cleaned = line.trim();
    if (cleaned.length > 0) {
      paragraphs.push(cleaned);
    }
  }
  return paragraphs.length > 0 ? paragraphs : [''];
};

export const replacePaperTextRun = (
  items: Array<NovelEditableBlock>,
  segment: NovelPaperTextRunSegment,
  rawText: string,
  createNextBlockId: () => string,
): Array<NovelEditableBlock> => {
  const nextContents = parsePaperTextToParagraphs(rawText);
  const existingRun = items.slice(segment.startIndex, segment.endIndex);
  const nextRunBlocks: Array<NovelEditableBlock> = nextContents.map((content, index) => {
    const existing = existingRun[index];
    return {
      id: existing !== undefined ? existing.id : createNextBlockId(),
      type: 'text',
      content,
    };
  });

  return [
    ...items.slice(0, segment.startIndex),
    ...nextRunBlocks,
    ...items.slice(segment.endIndex),
  ];
};
