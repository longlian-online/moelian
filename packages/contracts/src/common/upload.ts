import { z } from 'zod';

import { ContentType } from './enums.ts';
import {
  hasIncompleteImageDimensions,
  ImageDimensionsSchema,
  ImageDimensionValueSchema,
  INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
} from './image-dimensions.ts';
import {
  extractFileExtension,
  extractFileStem,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  MANGA_ALLOWED_EXTS,
  NOVEL_IMAGE_ALLOWED_EXTS,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_INDEX_TOO_LARGE_MESSAGE,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_LIMITS,
} from './upload-constants.ts';

export {
  ARCHIVE_ALLOWED_EXTS,
  extractFileExtension,
  extractFileStem,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  MANGA_ALLOWED_EXTS,
  NOVEL_IMAGE_ALLOWED_EXTS,
  NOVEL_INDEX_TOO_LARGE_MESSAGE,
  NOVEL_SOURCE_EXTS,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_LIMITS,
} from './upload-constants.ts';
export type {
  ArchiveAllowedExt,
  MangaAllowedExt,
  NovelImageAllowedExt,
  NovelSourceExt,
  SingleAssetAllowedExt,
} from './upload-constants.ts';

const UPLOAD_FILE_NAME_ALLOWED_EXTS = [
  ...new Set([...MANGA_ALLOWED_EXTS, ...NOVEL_IMAGE_ALLOWED_EXTS, ...SINGLE_ASSET_ALLOWED_EXTS]),
];

export const UPLOAD_IDENTIFIER_PATTERN = /^[\w-]{1,80}$/;
export const UPLOAD_FILE_NAME_PATTERN = new RegExp(
  `^[\\w-]+\\.(?:${UPLOAD_FILE_NAME_ALLOWED_EXTS.join('|')}|json)$`,
  'i',
);
const MANGA_PAGE_STEM_PATTERN = new RegExp(`^\\d{${UPLOAD_LIMITS.MANGA_PAGE_PAD_LENGTH}}$`);

export const MangaPageDimensionValueSchema = ImageDimensionValueSchema;

export const MangaPageDimensionsSchema = ImageDimensionsSchema;
export type MangaPageDimensions = z.infer<typeof MangaPageDimensionsSchema>;

export const MangaPageDimensionsMapSchema = z.record(
  z
    .string()
    .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
    .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
  MangaPageDimensionsSchema,
);
export type MangaPageDimensionsMap = z.infer<typeof MangaPageDimensionsMapSchema>;

export const ChapterUploadFileSchema = z.object({
  storageName: z
    .string()
    .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
    .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
  size: z
    .number()
    .int()
    .positive('文件大小必须大于 0')
    .max(UPLOAD_LIMITS.MAX_FILE_BYTES, '单文件不能超过50MB'),
  width: MangaPageDimensionValueSchema.optional(),
  height: MangaPageDimensionValueSchema.optional(),
});
export type ChapterUploadFile = z.infer<typeof ChapterUploadFileSchema>;

export const ChapterUploadFilesSchema = z
  .array(ChapterUploadFileSchema)
  .min(1, '上传文件清单不能为空')
  .max(
    UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER,
    `单章文件数不能超过 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER}`,
  )
  .superRefine((files, ctx) => {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (!file) continue;
      if (hasIncompleteImageDimensions(file)) {
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
        });
      }
    }
  });

const MANGA_DISALLOWED_EXT_MESSAGE = '漫画章节仅允许受支持的图片格式' as const;

const assertValidContentType = (contentType: ContentType): void => {
  switch (contentType) {
    case ContentType.Manga:
    case ContentType.Novel:
      return;
  }
  const exhaustive: never = contentType;
  throw new RangeError(`不支持的内容类型: ${String(exhaustive)}`);
};

export type ChapterUploadManifestIssueCode =
  | 'EMPTY_FILES'
  | 'TOO_MANY_FILES'
  | 'TOTAL_BYTES_EXCEEDED'
  | 'INVALID_ENTRY'
  | 'DUPLICATE_STORAGE_NAME'
  | 'DUPLICATE_FILE_STEM'
  | 'DISALLOWED_EXTENSION'
  | 'INVALID_MANGA_PAGE_NAME'
  | 'NON_CONSECUTIVE_MANGA_PAGES'
  | 'INCOMPLETE_IMAGE_DIMENSIONS'
  | 'MISSING_NOVEL_INDEX'
  | 'NOVEL_INDEX_TOO_LARGE'
  | 'EXTRA_JSON_FILE';

export interface ChapterUploadManifestIssue {
  code: ChapterUploadManifestIssueCode;
  message: string;
  index?: number;
  storageName?: string;
}

export interface ChapterUploadManifestResult {
  valid: boolean;
  issues: Array<ChapterUploadManifestIssue>;
  totalBytes: number;
}

const createChapterUploadFileIssue = (
  code: ChapterUploadManifestIssueCode,
  message: string,
  index: number,
  storageName: string,
): ChapterUploadManifestIssue => ({
  code,
  message,
  index,
  storageName,
});

export const isValidChapterUploadStorageName = (
  contentType: ContentType,
  storageName: string,
): boolean => {
  assertValidContentType(contentType);
  if (
    storageName.length > UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH ||
    !UPLOAD_FILE_NAME_PATTERN.test(storageName)
  ) {
    return false;
  }

  const ext = extractFileExtension(storageName);
  if (contentType === ContentType.Manga) {
    if (!isAllowedMangaExt(ext)) {
      return false;
    }
    const stem = extractFileStem(storageName);
    if (!MANGA_PAGE_STEM_PATTERN.test(stem)) {
      return false;
    }
    const pageNumber = Number(stem);
    return pageNumber >= 1 && pageNumber <= UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER;
  }

  if (storageName === NOVEL_INDEX_FILENAME) {
    return true;
  }
  return ext !== 'json' && isAllowedNovelImageExt(ext);
};

export const validateChapterUploadManifest = (
  contentType: ContentType,
  files: Array<ChapterUploadFile>,
): ChapterUploadManifestResult => {
  assertValidContentType(contentType);

  if (files.length === 0) {
    return {
      valid: false,
      issues: [{ code: 'EMPTY_FILES', message: '上传文件清单不能为空' }],
      totalBytes: 0,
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
    };
  }

  const issues: Array<ChapterUploadManifestIssue> = [];
  const seenStorageNames = new Set<string>();
  const seenStems = new Set<string>();
  const mangaPageNumbers = new Set<number>();
  let totalBytes = 0;
  let novelIndexCount = 0;

  for (let index = 0; index < files.length; index += 1) {
    const parsed = ChapterUploadFileSchema.safeParse(files[index]);
    if (!parsed.success) {
      issues.push({
        code: 'INVALID_ENTRY',
        message: parsed.error.issues[0]?.message ?? '上传文件条目无效',
        index,
      });
      continue;
    }

    const file = parsed.data;
    if (hasIncompleteImageDimensions(file)) {
      issues.push(
        createChapterUploadFileIssue(
          'INCOMPLETE_IMAGE_DIMENSIONS',
          INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
          index,
          file.storageName,
        ),
      );
    }
    const lowerStorageName = file.storageName.toLowerCase();
    const stem = extractFileStem(file.storageName);
    const lowerStem = stem.toLowerCase();

    if (seenStorageNames.has(lowerStorageName)) {
      issues.push(
        createChapterUploadFileIssue(
          'DUPLICATE_STORAGE_NAME',
          '存储文件名重复',
          index,
          file.storageName,
        ),
      );
    } else if (seenStems.has(lowerStem)) {
      issues.push(
        createChapterUploadFileIssue(
          'DUPLICATE_FILE_STEM',
          '文件基础名重复',
          index,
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
          createChapterUploadFileIssue(
            'DISALLOWED_EXTENSION',
            MANGA_DISALLOWED_EXT_MESSAGE,
            index,
            file.storageName,
          ),
        );
      }
      if (!MANGA_PAGE_STEM_PATTERN.test(stem)) {
        issues.push(
          createChapterUploadFileIssue(
            'INVALID_MANGA_PAGE_NAME',
            '漫画页文件名必须为 6 位连续数字编号',
            index,
            file.storageName,
          ),
        );
      } else {
        const pageNumber = Number(stem);
        if (pageNumber < 1 || pageNumber > files.length) {
          issues.push(
            createChapterUploadFileIssue(
              'NON_CONSECUTIVE_MANGA_PAGES',
              '漫画页码必须从 000001 起连续编号',
              index,
              file.storageName,
            ),
          );
        } else {
          mangaPageNumbers.add(pageNumber);
        }
      }
    } else if (file.storageName === NOVEL_INDEX_FILENAME) {
      novelIndexCount += 1;
      if (file.size > NOVEL_INDEX_MAX_BYTES) {
        issues.push(
          createChapterUploadFileIssue(
            'NOVEL_INDEX_TOO_LARGE',
            NOVEL_INDEX_TOO_LARGE_MESSAGE,
            index,
            file.storageName,
          ),
        );
      }
    } else if (ext === 'json') {
      issues.push(
        createChapterUploadFileIssue(
          'EXTRA_JSON_FILE',
          `小说只允许 ${NOVEL_INDEX_FILENAME} 索引`,
          index,
          file.storageName,
        ),
      );
    } else if (!isAllowedNovelImageExt(ext)) {
      issues.push(
        createChapterUploadFileIssue(
          'DISALLOWED_EXTENSION',
          '小说插图仅允许受支持的图片格式',
          index,
          file.storageName,
        ),
      );
    }

    totalBytes += file.size;
  }

  if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES) {
    issues.push({
      code: 'TOTAL_BYTES_EXCEEDED',
      message: '单章文件总大小超出允许上限',
    });
  }

  if (contentType === ContentType.Manga) {
    if (issues.length === 0 && mangaPageNumbers.size !== files.length) {
      issues.push({
        code: 'NON_CONSECUTIVE_MANGA_PAGES',
        message: '漫画页码必须从 000001 起连续编号',
      });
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
  };
};
