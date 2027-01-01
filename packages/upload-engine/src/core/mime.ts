import {
  extractFileExtension,
  isAllowedNovelImageExt,
  NOVEL_INDEX_FILENAME,
  SINGLE_ASSET_ALLOWED_EXTS,
} from '@moelian/contracts/common';
import type { NovelImageAllowedExt } from '@moelian/contracts/common';

export const DEFAULT_OCTET_STREAM_CONTENT_TYPE = 'application/octet-stream';
export const NOVEL_INDEX_CONTENT_TYPE = 'application/json; charset=utf-8';
export const WEBP_CONTENT_TYPE = 'image/webp';

const IMAGE_MIME_BY_EXT = {
  webp: WEBP_CONTENT_TYPE,
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
} as const satisfies Readonly<Record<NovelImageAllowedExt, string>>;

/** 供管理端 `<input type="file" accept>` 直接使用的单图资产 MIME 白名单字符串。 */
export const ADMIN_ASSET_ACCEPT: string = [
  ...new Set(SINGLE_ASSET_ALLOWED_EXTS.map((ext) => IMAGE_MIME_BY_EXT[ext])),
].join(',');

export const resolveImageContentType = (ext: string): string => {
  const normalized = ext.trim().toLowerCase();
  if (isAllowedNovelImageExt(normalized)) {
    return IMAGE_MIME_BY_EXT[normalized];
  }
  return DEFAULT_OCTET_STREAM_CONTENT_TYPE;
};

export const resolveStorageContentType = (storageName: string): string => {
  if (storageName === NOVEL_INDEX_FILENAME || extractFileExtension(storageName) === 'json') {
    return NOVEL_INDEX_CONTENT_TYPE;
  }
  return resolveImageContentType(extractFileExtension(storageName));
};
