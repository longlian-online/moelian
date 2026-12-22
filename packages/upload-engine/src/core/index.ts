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
  compareChapterTitles,
  compareCjkNatural,
  parseChapterSortKey,
  parseChineseNumeral,
} from './cjk-sort.ts';
export type { ChapterSortKey } from './cjk-sort.ts';

export {
  cleanWorkflowTitle,
  isOsJunkFileName,
  isOsJunkPath,
  normalizeUnicodeName,
  OS_JUNK_DIR_NAMES,
  OS_JUNK_FILE_NAMES,
  parseReleaseName,
} from './title-cleaner.ts';
export type { CleanedReleaseInfo } from './title-cleaner.ts';
