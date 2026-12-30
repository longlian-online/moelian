/**
 * 上传文件 MIME 类型映射与后台文件选择器 accept 常量模块。
 * 供客户端 XHR 直传 Content-Type 设置、服务端预签名与后台文件输入共用。
 */

import { NOVEL_INDEX_FILENAME, SINGLE_ASSET_ALLOWED_EXTS } from '@moelian/contracts/common';
import type { NovelImageAllowedExt } from '@moelian/contracts/common';

import { extractFileExtension, isAllowedNovelImageExt } from './key-layout.ts';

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

export const ADMIN_ASSET_ACCEPT: string = [
  ...new Set(SINGLE_ASSET_ALLOWED_EXTS.map((ext) => IMAGE_MIME_BY_EXT[ext])),
].join(',');

/** 根据图片扩展名解析对应 MIME 类型，未知扩展名回退为 application/octet-stream。 */
export const resolveImageContentType = (ext: string): string => {
  const normalized = ext.trim().toLowerCase();
  if (isAllowedNovelImageExt(normalized)) {
    return IMAGE_MIME_BY_EXT[normalized];
  }
  return DEFAULT_OCTET_STREAM_CONTENT_TYPE;
};

/** 根据对象存储文件名解析上传 Content-Type（index.json 返回 JSON，其余按图片后缀）。 */
export const resolveStorageContentType = (storageName: string): string => {
  if (storageName === NOVEL_INDEX_FILENAME || extractFileExtension(storageName) === 'json') {
    return NOVEL_INDEX_CONTENT_TYPE;
  }
  return resolveImageContentType(extractFileExtension(storageName));
};
