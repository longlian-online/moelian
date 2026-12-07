import {
  ContentType,
  countNovelWords,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexSchema,
  StagingFileEntrySchema,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { NovelIndexBlock, StagingFileEntry } from '@moelian/contracts/common';

import {
  extractFileExtension,
  extractFileStem,
  formatMangaPageName,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
} from './key-layout.ts';

const NOVEL_INDEX_INVALID_MESSAGE = '小说索引格式错误';
const NOVEL_INDEX_TOO_LARGE_MESSAGE = '小说索引不能超过10MB';
const MANGA_DISALLOWED_EXT_MESSAGE = '漫画章节仅允许受支持的图片格式';

export type ManifestValidationIssueCode =
  | 'EMPTY_FILES'
  | 'TOO_MANY_FILES'
  | 'INVALID_ENTRY'
  | 'DUPLICATE_FILE_ID'
  | 'DUPLICATE_STORAGE_NAME'
  | 'DUPLICATE_FILE_STEM'
  | 'DISALLOWED_EXTENSION'
  | 'NO_KEPT_FILES'
  | 'MISSING_NOVEL_INDEX'
  | 'NOVEL_INDEX_TOO_LARGE'
  | 'NOVEL_INDEX_NOT_KEPT'
  | 'EXTRA_JSON_FILE';

export interface ManifestValidationIssue {
  readonly code: ManifestValidationIssueCode;
  readonly message: string;
  readonly index?: number;
  readonly fileId?: string;
  readonly storageName?: string;
}

export interface ValidateStagingManifestOptions {
  readonly requireKept?: boolean;
}

export interface ManifestValidationResult {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<ManifestValidationIssue>;
  readonly totalBytes: number;
  readonly keptCount: number;
}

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

const assertValidContentType = (contentType: ContentType): void => {
  switch (contentType) {
    case ContentType.Manga:
    case ContentType.Novel:
      return;
  }
  const exhaustive: never = contentType;
  throw new RangeError(`不支持的内容类型: ${String(exhaustive)}`);
};

const createFileIssue = (
  code: ManifestValidationIssueCode,
  message: string,
  index: number,
  fileId: string,
  storageName: string,
): ManifestValidationIssue => ({
  code,
  message,
  index,
  fileId,
  storageName,
});

export const validateStagingManifest = (
  contentType: ContentType,
  files: ReadonlyArray<StagingFileEntry>,
  options?: ValidateStagingManifestOptions,
): ManifestValidationResult => {
  assertValidContentType(contentType);
  const requireKept = options?.requireKept ?? true;

  if (files.length === 0) {
    return {
      valid: false,
      issues: [{ code: 'EMPTY_FILES', message: '暂存文件清单不能为空' }],
      totalBytes: 0,
      keptCount: 0,
    };
  }

  if (files.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
    return {
      valid: false,
      issues: [
        {
          code: 'TOO_MANY_FILES',
          message: `单章文件数不能超过 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER}`,
        },
      ],
      totalBytes: 0,
      keptCount: 0,
    };
  }

  const issues: Array<ManifestValidationIssue> = [];
  const seenFileIds = new Set<string>();
  const seenStorageNames = new Set<string>();
  const seenStems = new Set<string>();
  let totalBytes = 0;
  let keptCount = 0;
  let novelIndexCount = 0;

  for (let index = 0; index < files.length; index += 1) {
    const rawFile = files[index];
    const parsed = StagingFileEntrySchema.safeParse(rawFile);
    if (!parsed.success) {
      issues.push({
        code: 'INVALID_ENTRY',
        message: parsed.error.issues[0]?.message ?? '暂存文件条目无效',
        index,
      });
      continue;
    }

    const file = parsed.data;
    if (seenFileIds.has(file.fileId)) {
      issues.push(
        createFileIssue('DUPLICATE_FILE_ID', '文件标识重复', index, file.fileId, file.storageName),
      );
    } else {
      seenFileIds.add(file.fileId);
    }

    const lowerStorageName = file.storageName.toLowerCase();
    const lowerStem = extractFileStem(file.storageName).toLowerCase();
    if (seenStorageNames.has(lowerStorageName)) {
      issues.push(
        createFileIssue(
          'DUPLICATE_STORAGE_NAME',
          '存储文件名重复',
          index,
          file.fileId,
          file.storageName,
        ),
      );
    } else if (seenStems.has(lowerStem)) {
      issues.push(
        createFileIssue(
          'DUPLICATE_FILE_STEM',
          '文件基础名重复',
          index,
          file.fileId,
          file.storageName,
        ),
      );
    }
    seenStorageNames.add(lowerStorageName);
    seenStems.add(lowerStem);

    const ext = extractFileExtension(file.storageName);
    if (contentType === ContentType.Manga) {
      if (!isAllowedMangaExt(ext)) {
        issues.push(
          createFileIssue(
            'DISALLOWED_EXTENSION',
            MANGA_DISALLOWED_EXT_MESSAGE,
            index,
            file.fileId,
            file.storageName,
          ),
        );
      }
    } else if (file.storageName === NOVEL_INDEX_FILENAME) {
      novelIndexCount += 1;
      if (file.size > NOVEL_INDEX_MAX_BYTES) {
        issues.push(
          createFileIssue(
            'NOVEL_INDEX_TOO_LARGE',
            NOVEL_INDEX_TOO_LARGE_MESSAGE,
            index,
            file.fileId,
            file.storageName,
          ),
        );
      }
      if (!file.kept) {
        issues.push(
          createFileIssue(
            'NOVEL_INDEX_NOT_KEPT',
            `小说索引 ${NOVEL_INDEX_FILENAME} 必须保持保留状态`,
            index,
            file.fileId,
            file.storageName,
          ),
        );
      }
    } else if (ext === 'json') {
      issues.push(
        createFileIssue(
          'EXTRA_JSON_FILE',
          `小说只允许 ${NOVEL_INDEX_FILENAME} 索引`,
          index,
          file.fileId,
          file.storageName,
        ),
      );
    } else if (!isAllowedNovelImageExt(ext)) {
      issues.push(
        createFileIssue(
          'DISALLOWED_EXTENSION',
          '小说插图仅允许受支持的图片格式',
          index,
          file.fileId,
          file.storageName,
        ),
      );
    }

    if (file.kept) {
      keptCount += 1;
      totalBytes += file.size;
    }
  }

  if (contentType === ContentType.Manga) {
    if (requireKept && keptCount === 0) {
      issues.push({ code: 'NO_KEPT_FILES', message: '漫画章节至少保留 1 页有效图片' });
    }
  } else if (novelIndexCount === 0) {
    issues.push({
      code: 'MISSING_NOVEL_INDEX',
      message: `小说缺少 ${NOVEL_INDEX_FILENAME}`,
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    totalBytes,
    keptCount,
  };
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
