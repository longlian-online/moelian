import { z } from 'zod';

import { ContentType } from './enums.ts';
import { NOVEL_INDEX_FILENAME, NOVEL_INDEX_MAX_BYTES } from './novel.ts';
import { MAX_INT32 } from './primitives.ts';
import { DAY_MS } from './time.ts';

export const UPLOAD_LIMITS = {
  MAX_FILE_BYTES: 50 * 1024 * 1024,
  MAX_INPUT_FILE_BYTES: 512 * 1024 * 1024,
  MAX_SINGLE_ASSET_BYTES: 10 * 1024 * 1024,
  MAX_FILES_PER_CHAPTER: 1000,
  MAX_CHAPTERS_PER_IMPORT: 100,
  MAX_CHAPTER_TITLE_LENGTH: 128,
  MAX_STORAGE_FILE_NAME_LENGTH: 128,
  MAX_BATCH_FILES: 10_000,
  MAX_BATCH_BYTES: MAX_INT32,
  MANGA_PAGE_PAD_LENGTH: 6,
  STAGING_UPLOADING_TTL_MS: DAY_MS,
  STAGING_READY_TTL_MS: 14 * DAY_MS,
  STAGING_CLEANUP_GRACE_MS: 10 * 60 * 1000,
  MAX_ARCHIVE_NESTING_DEPTH: 2,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES: 2 * 1024 * 1024 * 1024,
  MAX_ARCHIVE_COMPRESSION_RATIO: 100,
  MAX_IMAGE_CANVAS_EDGE: 16_383,
  MAX_IMAGE_FAST_PATH_PIXELS: 60_000_000,
  MAX_LONG_STRIP_SLICE_HEIGHT: 4000,
  MAX_IN_FLIGHT_DECODE_PIXELS: 80_000_000,
} as const;

export const UPLOAD_RAW_NAME_MAX_LENGTH = 255;
export const STAGING_FLAGGED_REASON_MAX_LENGTH = 64;
export const SUGGESTED_WORK_META_TEXT_MAX_LENGTH = 128;

export const MANGA_ALLOWED_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'bmp', 'avif'] as const;
export type MangaAllowedExt = (typeof MANGA_ALLOWED_EXTS)[number];

export const NOVEL_IMAGE_ALLOWED_EXTS = [
  'webp',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'bmp',
  'avif',
] as const;
export type NovelImageAllowedExt = (typeof NOVEL_IMAGE_ALLOWED_EXTS)[number];

export const SINGLE_ASSET_ALLOWED_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'avif'] as const;
export type SingleAssetAllowedExt = (typeof SINGLE_ASSET_ALLOWED_EXTS)[number];

export const NOVEL_SOURCE_EXTS = ['txt', 'docx', 'epub'] as const;
export type NovelSourceExt = (typeof NOVEL_SOURCE_EXTS)[number];

export const ARCHIVE_ALLOWED_EXTS = ['zip', 'cbz'] as const;
export type ArchiveAllowedExt = (typeof ARCHIVE_ALLOWED_EXTS)[number];

const MANGA_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(MANGA_ALLOWED_EXTS);
const NOVEL_IMAGE_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(NOVEL_IMAGE_ALLOWED_EXTS);
const SINGLE_ASSET_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(SINGLE_ASSET_ALLOWED_EXTS);

const UPLOAD_FILE_NAME_ALLOWED_EXTS: ReadonlyArray<string> = [
  ...new Set([...MANGA_ALLOWED_EXTS, ...NOVEL_IMAGE_ALLOWED_EXTS, ...SINGLE_ASSET_ALLOWED_EXTS]),
];

export const isAllowedMangaExt = (ext: string): ext is MangaAllowedExt =>
  MANGA_ALLOWED_EXT_SET.has(ext);

export const isAllowedNovelImageExt = (ext: string): ext is NovelImageAllowedExt =>
  NOVEL_IMAGE_ALLOWED_EXT_SET.has(ext);

export const isAllowedSingleAssetExt = (ext: string): ext is SingleAssetAllowedExt =>
  SINGLE_ASSET_ALLOWED_EXT_SET.has(ext);

export const UPLOAD_STAGING_PREFIX = 'UploadStaging/' as const;
export const UPLOAD_IDENTIFIER_PATTERN = /^[\w-]{1,80}$/;
export const UPLOAD_FILE_NAME_PATTERN = new RegExp(
  `^[\\w-]+\\.(?:${UPLOAD_FILE_NAME_ALLOWED_EXTS.join('|')}|json)$`,
  'i',
);

export const StagingFileEntrySchema = z.object({
  fileId: z.string().regex(UPLOAD_IDENTIFIER_PATTERN, '文件标识无效'),
  storageName: z
    .string()
    .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
    .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
  originalName: z.string().trim().min(1).max(UPLOAD_RAW_NAME_MAX_LENGTH),
  size: z
    .number()
    .int()
    .positive('文件大小必须大于 0')
    .max(UPLOAD_LIMITS.MAX_FILE_BYTES, '单文件不能超过50MB'),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  kept: z.boolean(),
  flaggedReason: z.string().trim().min(1).max(STAGING_FLAGGED_REASON_MAX_LENGTH).optional(),
});
export type StagingFileEntry = z.infer<typeof StagingFileEntrySchema>;

export const StagingFilesSchema = z
  .array(StagingFileEntrySchema)
  .min(1)
  .max(UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER);

export const SuggestedWorkMetaSchema = z.object({
  workTitle: z.string().trim().min(1).max(SUGGESTED_WORK_META_TEXT_MAX_LENGTH).optional(),
  author: z.string().trim().min(1).max(SUGGESTED_WORK_META_TEXT_MAX_LENGTH).optional(),
  group: z.string().trim().min(1).max(SUGGESTED_WORK_META_TEXT_MAX_LENGTH).optional(),
  rawSourceName: z.string().trim().min(1).max(UPLOAD_RAW_NAME_MAX_LENGTH).optional(),
});
export type SuggestedWorkMeta = z.infer<typeof SuggestedWorkMetaSchema>;

const extractBaseName = (keyOrName: string): string =>
  keyOrName
    .replaceAll('\\', '/')
    .split('/')
    .findLast((segment) => segment.length > 0) ?? '';

export const extractFileStem = (keyOrName: string): string => {
  const baseName = extractBaseName(keyOrName);
  const dotIndex = baseName.lastIndexOf('.');
  return dotIndex <= 0 ? baseName : baseName.slice(0, dotIndex);
};

export const extractFileExtension = (keyOrName: string): string => {
  const baseName = extractBaseName(keyOrName);
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return '';
  }
  return baseName.slice(dotIndex + 1).toLowerCase();
};

export const MANGA_DISALLOWED_EXT_MESSAGE = '漫画章节仅允许受支持的图片格式' as const;
export const NOVEL_INDEX_TOO_LARGE_MESSAGE = '小说索引不能超过10MB' as const;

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
  } else if (novelIndexCount !== 1) {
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
