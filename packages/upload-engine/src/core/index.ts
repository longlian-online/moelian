/**
 * 上传引擎纯同构核心入口（零 DOM / Node 依赖），前后端与构建器配置共用。
 * 统一导出文件魔数、图片尺寸与压缩决策、存储路径布局、MIME、小说索引校验及通用工具。
 */

export const UPLOAD_ENGINE_PACKAGE_NAME = '@moelian/upload-engine';

// 涵盖 webp/jpeg/png 编解码子路径，放在纯同构（零 DOM/Node）/core 真源供构建器 Node 配置安全消费
export const UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE: ReadonlyArray<string> = [
  '@jsquash/webp',
  '@jsquash/webp/encode',
  '@jsquash/webp/decode',
  '@jsquash/jpeg',
  '@jsquash/jpeg/decode',
  '@jsquash/png',
  '@jsquash/png/decode',
];

export { detectBlobMagic, detectBufferMagic } from './file-magic.ts';
export type { BlobSliceLike, DetectedMagicResult } from './file-magic.ts';

export {
  compareNatural,
  DEFAULT_FALLBACK_TITLE,
  isOsJunkFileName,
  isOsJunkPath,
  LINE_BREAK_PATTERN,
  normalizeUnicodeName,
  OS_JUNK_DIR_NAMES,
  OS_JUNK_FILE_NAMES,
  truncateSafe,
} from './file-names.ts';

export { isAnimatedWebp, probeImageDimensions } from './image-dimensions.ts';
export type { ImageDimensions } from './image-dimensions.ts';

export {
  inspectWebpPassThrough,
  normalizePixelCropArea,
  normalizeRightAngleRotation,
  resolveImageResizeTarget,
} from './image-compression.ts';
export type { ImageResizeTarget, PixelCropArea, RightAngleRotation } from './image-compression.ts';

export {
  extractChapterPrefix,
  extractFileExtension,
  extractFileStem,
  extractMangaPrefix,
  extractNovelPrefix,
  formatMangaPageName,
  formatNovelImageName,
  formatNovelImageStem,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  normalizeStorageKey,
  normalizeStoragePrefix,
  singleAssetObjectKey,
} from './key-layout.ts';

export {
  parseAndValidateNovelIndex,
  utf8ByteLength,
  validateNovelIndexBlocks,
} from './manifest.ts';
export type {
  NovelIndexValidationIssueCode,
  NovelIndexValidationResult,
  PromoteFileMapping,
} from './manifest.ts';

export {
  ADMIN_ASSET_ACCEPT,
  DEFAULT_OCTET_STREAM_CONTENT_TYPE,
  NOVEL_INDEX_CONTENT_TYPE,
  resolveImageContentType,
  resolveStorageContentType,
  WEBP_CONTENT_TYPE,
} from './mime.ts';

export {
  computeInFlightPercent,
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  formatByteLimit,
  formatTransferSpeed,
  isUploadAbortError,
  MAX_IN_FLIGHT_PERCENT,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from './upload-utils.ts';
