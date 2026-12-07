import {
  ContentType,
  countNovelWords,
  MANGA_DISALLOWED_EXT_MESSAGE,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_INDEX_TOO_LARGE_MESSAGE,
  NovelIndexSchema,
  validateStagingManifest,
} from '@moelian/contracts/common';
import type {
  ManifestValidationIssue,
  NovelIndexBlock,
  StagingFileEntry,
} from '@moelian/contracts/common';

import {
  extractFileExtension,
  extractFileStem,
  formatMangaPageName,
  isAllowedMangaExt,
} from './key-layout.ts';

export { validateStagingManifest } from '@moelian/contracts/common';
export type {
  ManifestValidationIssue,
  ManifestValidationIssueCode,
  ManifestValidationResult,
  ValidateStagingManifestOptions,
} from '@moelian/contracts/common';

const NOVEL_INDEX_INVALID_MESSAGE = '小说索引格式错误';

export interface PromoteFileMapping {
  readonly sourceName: string;
  readonly targetName: string;
  readonly expectedSize: number;
}

export interface PromoteFilePlan {
  readonly files: ReadonlyArray<PromoteFileMapping>;
  readonly totalBytes: number;
  readonly pageCount: number | null;
}

export type NovelIndexValidationResult =
  | {
      readonly valid: true;
      readonly blocks: ReadonlyArray<NovelIndexBlock>;
      readonly wordCount: number;
      readonly byteLength: number;
      readonly referencedImageStems: ReadonlyArray<string>;
    }
  | {
      readonly valid: false;
      readonly code: 'INVALID_JSON' | 'INVALID_SCHEMA' | 'INDEX_TOO_LARGE';
      readonly message: string;
    }
  | {
      readonly valid: false;
      readonly code: 'MISSING_IMAGE_REF';
      readonly message: string;
      readonly missingImageStems: ReadonlyArray<string>;
    };

export type NovelIndexValidationIssueCode = Extract<
  NovelIndexValidationResult,
  { readonly valid: false }
>['code'];

export class ManifestValidationError extends Error {
  readonly issues: ReadonlyArray<ManifestValidationIssue>;

  constructor(
    issues: ReadonlyArray<ManifestValidationIssue>,
    message?: string,
    options?: ErrorOptions,
  ) {
    super(message ?? issues[0]?.message ?? '暂存文件清单校验失败', options);
    this.name = 'ManifestValidationError';
    this.issues = issues;
  }
}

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

export const buildPromoteFilePlan = (
  contentType: ContentType,
  files: ReadonlyArray<StagingFileEntry>,
): PromoteFilePlan => {
  const validation = validateStagingManifest(contentType, files, { requireKept: true });
  if (!validation.valid) {
    throw new ManifestValidationError(validation.issues);
  }

  const keptFiles = files.filter((file) => file.kept);
  if (contentType === ContentType.Manga) {
    const mappings: Array<PromoteFileMapping> = [];
    for (let index = 0; index < keptFiles.length; index += 1) {
      const file = keptFiles[index];
      if (file === undefined) {
        continue;
      }
      const ext = extractFileExtension(file.storageName);
      if (!isAllowedMangaExt(ext)) {
        throw new RangeError(MANGA_DISALLOWED_EXT_MESSAGE);
      }
      mappings.push({
        sourceName: file.storageName,
        targetName: formatMangaPageName(index, ext),
        expectedSize: file.size,
      });
    }
    return {
      files: mappings,
      totalBytes: validation.totalBytes,
      pageCount: mappings.length,
    };
  }

  const mappings: Array<PromoteFileMapping> = keptFiles.map((file) => ({
    sourceName: file.storageName,
    targetName: file.storageName,
    expectedSize: file.size,
  }));
  return {
    files: mappings,
    totalBytes: validation.totalBytes,
    pageCount: null,
  };
};

export const extractNovelImageStems = (
  files: ReadonlyArray<Pick<StagingFileEntry, 'storageName' | 'kept'>>,
): ReadonlySet<string> => {
  const stems = new Set<string>();
  for (const file of files) {
    if (file.kept && file.storageName !== NOVEL_INDEX_FILENAME) {
      stems.add(extractFileStem(file.storageName));
    }
  }
  return stems;
};

/** 校验小说索引块、规范化 JSON 字节上限与插图引用闭合；byteLength 为 JSON.stringify(blocks) 的 UTF-8 字节数。 */
export const validateNovelIndexBlocks = (
  rawBlocks: unknown,
  availableImageStems: ReadonlySet<string>,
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

/** 先按 rawText UTF-8 字节预拦超限再解析，成功返回的 byteLength 为规范化 JSON.stringify(blocks) 字节数。 */
export const parseAndValidateNovelIndex = (
  rawText: string,
  availableImageStems: ReadonlySet<string>,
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
