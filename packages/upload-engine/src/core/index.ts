// 供 apps/admin/vite.config.ts 在 Node 配置阶段安全消费的 WASM 预构建排除列表。
export const UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE: ReadonlyArray<string> = [
  '@jsquash/webp',
  '@jsquash/webp/encode',
  '@jsquash/webp/decode',
  '@jsquash/jpeg',
  '@jsquash/jpeg/decode',
  '@jsquash/png',
  '@jsquash/png/decode',
];

export type { PixelCropArea, RightAngleRotation } from './image-compression.ts';

export {
  extractChapterPrefix,
  formatMangaPageName,
  normalizeStorageKey,
  normalizeStoragePrefix,
  singleAssetObjectKey,
} from './key-layout.ts';

export { validateNovelIndexBlocks } from './manifest.ts';
export type {
  NovelIndexValidationIssueCode,
  NovelIndexValidationResult,
  PromoteFileMapping,
} from './manifest.ts';

export { ADMIN_ASSET_ACCEPT } from './mime.ts';

export {
  computeInFlightPercent,
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  formatTransferSpeed,
  isUploadAbortError,
  MAX_PERCENT,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from './upload-utils.ts';
