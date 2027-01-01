export const MAX_IMAGE_CANVAS_EDGE = 16_383;
export const NOVEL_INDEX_FILENAME = 'index.json';
export const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;
export const NOVEL_INDEX_TOO_LARGE_MESSAGE = '小说索引不能超过10MB' as const;

const MAX_INT32_LIMIT = 2_147_483_647;

export const UPLOAD_LIMITS = {
  MAX_FILE_BYTES: 50 * 1024 * 1024,
  MAX_INPUT_FILE_BYTES: 512 * 1024 * 1024,
  MAX_SINGLE_ASSET_BYTES: 10 * 1024 * 1024,
  MAX_FILES_PER_CHAPTER: 1000,
  MAX_CHAPTERS_PER_IMPORT: 100,
  MAX_CHAPTER_TITLE_LENGTH: 128,
  MAX_STORAGE_FILE_NAME_LENGTH: 128,
  MAX_BATCH_FILES: 10_000,
  MAX_BATCH_BYTES: MAX_INT32_LIMIT,
  MANGA_PAGE_PAD_LENGTH: 6,
  MAX_ARCHIVE_NESTING_DEPTH: 1,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES: 2 * 1024 * 1024 * 1024,
  MAX_ARCHIVE_COMPRESSION_RATIO: 100,
  MAX_IMAGE_CANVAS_EDGE,
  MAX_IMAGE_FAST_PATH_PIXELS: 60_000_000,
  MAX_LONG_STRIP_SLICE_HEIGHT: 4000,
  MAX_IN_FLIGHT_DECODE_PIXELS: 80_000_000,
} as const;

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

export const NOVEL_SOURCE_EXTS = ['txt', 'docx'] as const;
export type NovelSourceExt = (typeof NOVEL_SOURCE_EXTS)[number];

export const ARCHIVE_ALLOWED_EXTS = ['zip', 'cbz'] as const;
export type ArchiveAllowedExt = (typeof ARCHIVE_ALLOWED_EXTS)[number];

const MANGA_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(MANGA_ALLOWED_EXTS);
const NOVEL_IMAGE_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(NOVEL_IMAGE_ALLOWED_EXTS);
const SINGLE_ASSET_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(SINGLE_ASSET_ALLOWED_EXTS);
const NOVEL_SOURCE_EXT_SET: ReadonlySet<string> = new Set(NOVEL_SOURCE_EXTS);
const ARCHIVE_ALLOWED_EXT_SET: ReadonlySet<string> = new Set(ARCHIVE_ALLOWED_EXTS);

export const isAllowedMangaExt = (ext: string): ext is MangaAllowedExt =>
  MANGA_ALLOWED_EXT_SET.has(ext);

export const isAllowedNovelImageExt = (ext: string): ext is NovelImageAllowedExt =>
  NOVEL_IMAGE_ALLOWED_EXT_SET.has(ext);

export const isAllowedSingleAssetExt = (ext: string): ext is SingleAssetAllowedExt =>
  SINGLE_ASSET_ALLOWED_EXT_SET.has(ext);

export const isNovelSourceExt = (ext: string): ext is NovelSourceExt =>
  NOVEL_SOURCE_EXT_SET.has(ext);

export const isArchiveExt = (ext: string): ext is ArchiveAllowedExt =>
  ARCHIVE_ALLOWED_EXT_SET.has(ext);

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
