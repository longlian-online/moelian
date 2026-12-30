import {
  countNovelWords,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_INDEX_TOO_LARGE_MESSAGE,
  NovelIndexSchema,
} from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

const NOVEL_INDEX_INVALID_MESSAGE = '小说索引格式错误';

export interface PromoteFileMapping {
  sourceName: string;
  targetName: string;
  expectedSize: number;
}

export type NovelIndexValidationResult =
  | {
      valid: true;
      blocks: Array<NovelIndexBlock>;
      wordCount: number;
      byteLength: number;
      referencedImageStems: Array<string>;
    }
  | {
      valid: false;
      code: 'INVALID_JSON' | 'INVALID_SCHEMA' | 'INDEX_TOO_LARGE';
      message: string;
    }
  | {
      valid: false;
      code: 'MISSING_IMAGE_REF';
      message: string;
      missingImageStems: Array<string>;
    };

export type NovelIndexValidationIssueCode = Extract<
  NovelIndexValidationResult,
  { valid: false }
>['code'];

// core 编译域（纯 ES2024，零 DOM/Node 类型）无全局 TextEncoder，零分配直算 UTF-8 字节数。
export const utf8ByteLength = (text: string): number => {
  let bytes = 0;
  for (const ch of text) {
    const codePoint = ch.codePointAt(0);
    if (codePoint === undefined) {
      continue;
    }
    if (codePoint <= 0x7f) {
      bytes += 1;
    } else if (codePoint <= 0x7ff) {
      bytes += 2;
    } else if (codePoint <= 0xffff) {
      bytes += 3;
    } else {
      bytes += 4;
    }
  }
  return bytes;
};

export const validateNovelIndexBlocks = (
  rawBlocks: unknown,
  availableImageStems: Set<string>,
): NovelIndexValidationResult => {
  const parsed = NovelIndexSchema.safeParse(rawBlocks);
  if (!parsed.success) {
    return {
      valid: false,
      code: 'INVALID_SCHEMA',
      message: NOVEL_INDEX_INVALID_MESSAGE,
    };
  }

  const blocks = parsed.data;
  const byteLength = utf8ByteLength(JSON.stringify(blocks));
  if (byteLength > NOVEL_INDEX_MAX_BYTES) {
    return {
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: NOVEL_INDEX_TOO_LARGE_MESSAGE,
    };
  }

  const referencedImageStems: Array<string> = [];
  const seenReferenced = new Set<string>();
  const missingImageStems: Array<string> = [];
  const seenMissing = new Set<string>();

  for (const block of blocks) {
    if (block.type !== 'img') {
      continue;
    }
    if (!seenReferenced.has(block.url)) {
      seenReferenced.add(block.url);
      referencedImageStems.push(block.url);
    }
    if (!availableImageStems.has(block.url) && !seenMissing.has(block.url)) {
      seenMissing.add(block.url);
      missingImageStems.push(block.url);
    }
  }

  if (missingImageStems.length > 0) {
    return {
      valid: false,
      code: 'MISSING_IMAGE_REF',
      message: '小说索引引用了不存在的插图',
      missingImageStems,
    };
  }

  return {
    valid: true,
    blocks,
    wordCount: countNovelWords(blocks),
    byteLength,
    referencedImageStems,
  };
};

export const parseAndValidateNovelIndex = (
  rawText: string,
  availableImageStems: Set<string>,
): NovelIndexValidationResult => {
  if (utf8ByteLength(rawText) > NOVEL_INDEX_MAX_BYTES) {
    return {
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: NOVEL_INDEX_TOO_LARGE_MESSAGE,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      valid: false,
      code: 'INVALID_JSON',
      message: NOVEL_INDEX_INVALID_MESSAGE,
    };
  }

  return validateNovelIndexBlocks(parsed, availableImageStems);
};
