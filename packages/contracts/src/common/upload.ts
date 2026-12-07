import { z } from 'zod';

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
// TODO(upload-engine, Slice 7): 兼容旧 UploadBatch 链路，新代码统一用 /core 的 extractFileStem/extractFileExtension
export const FILE_EXT_PATTERN = /\.[^.]+$/;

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
