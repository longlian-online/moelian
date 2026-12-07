export const UPLOAD_ENGINE_PACKAGE_NAME = '@moelian/upload-engine';

// 含 Slice 3 即将接入的 jpeg/png 编解码子路径，放在纯同构（零 DOM/Node）/core 真源供构建器 Node 配置安全消费
export const UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE: ReadonlyArray<string> = [
  '@jsquash/webp',
  '@jsquash/webp/encode',
  '@jsquash/webp/decode',
  '@jsquash/jpeg',
  '@jsquash/jpeg/decode',
  '@jsquash/png',
  '@jsquash/png/decode',
];

// TODO(upload-engine, Slice 3): 过渡占位导出供 /server 与 /client 占位引用，待 Slice 2/3 替换后移除
export interface UploadEngineEntryInfo {
  readonly packageName: string;
  readonly entry: 'core' | 'client' | 'server';
}

export const getUploadEngineCoreInfo = (): UploadEngineEntryInfo => ({
  packageName: UPLOAD_ENGINE_PACKAGE_NAME,
  entry: 'core',
});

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
  isStagingPrefix,
  normalizeStorageKey,
  normalizeStoragePrefix,
  singleAssetObjectKey,
  stagingObjectKey,
  stagingPrefix,
} from './key-layout.ts';

export {
  buildPromoteFilePlan,
  extractNovelImageStems,
  ManifestValidationError,
  parseAndValidateNovelIndex,
  utf8ByteLength,
  validateNovelIndexBlocks,
  validateStagingManifest,
} from './manifest.ts';
export type {
  ManifestValidationIssue,
  ManifestValidationIssueCode,
  ManifestValidationResult,
  NovelIndexValidationIssueCode,
  NovelIndexValidationResult,
  PromoteFileMapping,
  PromoteFilePlan,
  ValidateStagingManifestOptions,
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
  parseBundleMeta,
  parseReleaseName,
} from './title-cleaner.ts';
export type { CleanedReleaseInfo, ParseReleaseNameOptions } from './title-cleaner.ts';

export { detectSuspiciousTailPage, TAIL_PAGE_FLAG_REASONS } from './tail-page.ts';
export type { TailPageContext, TailPageFlagReason, TailPageFlagResult } from './tail-page.ts';

export type { StagingFileEntry, SuggestedWorkMeta } from '@moelian/contracts/common';
