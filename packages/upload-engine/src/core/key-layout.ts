/**
 * 对象存储路径与标准化文件名规范模块（前后端路径布局单一真源）。
 * 负责防路径穿越校验、章节目录前缀生成、单资源对象键及漫画/小说插图命名。
 */

import {
  AdminResourceUploadType,
  ContentType,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  ResourceType,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { MangaAllowedExt, NovelImageAllowedExt } from '@moelian/contracts/common';

export {
  extractFileExtension,
  extractFileStem,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
} from '@moelian/contracts/common';

const INVALID_STORAGE_PATH_MESSAGE = '非法对象存储路径';
const ADMIN_RESOURCE_UPLOAD_TYPE_SET: ReadonlySet<string> = new Set(
  Object.values(AdminResourceUploadType),
);

/** 校验拆分后的路径段不含空段、.、..、空字节或反斜杠，防路径穿越。 */
const assertSafeSegments = (segments: Array<string>): void => {
  if (segments.length === 0) {
    throw new RangeError(INVALID_STORAGE_PATH_MESSAGE);
  }
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\0') ||
      segment.includes('\\')
    ) {
      throw new RangeError(INVALID_STORAGE_PATH_MESSAGE);
    }
  }
};

/** 校验归属键或令牌满足安全标识符正则，非法时抛出 RangeError。 */
const assertValidIdentifier = (value: string, label: string): void => {
  if (!UPLOAD_IDENTIFIER_PATTERN.test(value)) {
    throw new RangeError(`无效的${label}`);
  }
};

/** 校验文件 0-based 序号处于单章允许的文件数上限内。 */
const assertValidZeroBasedIndex = (zeroBasedIndex: number): void => {
  if (
    !Number.isSafeInteger(zeroBasedIndex) ||
    zeroBasedIndex < 0 ||
    zeroBasedIndex >= UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER
  ) {
    throw new RangeError('文件序号超出允许范围');
  }
};

/** 按资源类型、归属键与令牌拼装标准化章节存储目录前缀。 */
const extractResourcePrefix = (
  resourceType: typeof ResourceType.ExtractManga | typeof ResourceType.ExtractNovel,
  ownerKey: string,
  token: string,
): string => {
  assertValidIdentifier(ownerKey, '资源归属标识');
  assertValidIdentifier(token, '资源令牌');
  return `${resourceType}/${ownerKey}/${token}/`;
};

/** 去除前导斜杠并校验安全段，返回规范化对象存储键（禁止目录尾斜杠）。 */
export const normalizeStorageKey = (rawKey: string): string => {
  const trimmed = rawKey.startsWith('/') ? rawKey.slice(1) : rawKey;
  if (trimmed.length === 0 || trimmed.endsWith('/')) {
    throw new RangeError(INVALID_STORAGE_PATH_MESSAGE);
  }
  const segments = trimmed.split('/');
  assertSafeSegments(segments);
  return segments.join('/');
};

/** 规范化对象存储目录前缀，去前导斜杠、校验各路径段并保证以单斜杠结尾。 */
export const normalizeStoragePrefix = (rawPrefix: string): string => {
  const withoutLeading = rawPrefix.startsWith('/') ? rawPrefix.slice(1) : rawPrefix;
  const withoutTrailing = withoutLeading.endsWith('/')
    ? withoutLeading.slice(0, -1)
    : withoutLeading;
  const segments = withoutTrailing.split('/');
  assertSafeSegments(segments);
  return `${segments.join('/')}/`;
};

/** 生成漫画提取目录存储前缀（ExtractManga/<ownerKey>/<token>/）。 */
export const extractMangaPrefix = (ownerKey: string, token: string): string =>
  extractResourcePrefix(ResourceType.ExtractManga, ownerKey, token);

/** 生成小说提取目录存储前缀（ExtractNovel/<ownerKey>/<token>/）。 */
export const extractNovelPrefix = (ownerKey: string, token: string): string =>
  extractResourcePrefix(ResourceType.ExtractNovel, ownerKey, token);

/** 根据内容类型（漫画/小说）分发生成对应章节的对象存储目录前缀。 */
export const extractChapterPrefix = (
  contentType: ContentType,
  ownerKey: string,
  token: string,
): string => {
  switch (contentType) {
    case ContentType.Manga:
      return extractMangaPrefix(ownerKey, token);
    case ContentType.Novel:
      return extractNovelPrefix(ownerKey, token);
  }
  const exhaustive: never = contentType;
  throw new RangeError(`不支持的内容类型: ${String(exhaustive)}`);
};

/** 校验类型、标识与扩展名并生成后台单资源（封面/头像等）对象存储键。 */
export const singleAssetObjectKey = (
  kind: AdminResourceUploadType,
  assetId: string,
  ext: string,
): string => {
  if (!ADMIN_RESOURCE_UPLOAD_TYPE_SET.has(kind)) {
    throw new RangeError('不支持的资源类型');
  }
  assertValidIdentifier(assetId, '资源标识');
  const normalizedExt = ext.trim().toLowerCase();
  if (!isAllowedSingleAssetExt(normalizedExt)) {
    throw new RangeError('不支持的资源文件格式');
  }
  return `${kind}/${assetId}.${normalizedExt}`;
};

/** 0-based 序号转 1-based 六位零填充漫画页名（如 0 -> 000001.webp）。 */
export const formatMangaPageName = (
  zeroBasedIndex: number,
  ext: MangaAllowedExt = 'webp',
): string => {
  assertValidZeroBasedIndex(zeroBasedIndex);
  if (!isAllowedMangaExt(ext)) {
    throw new RangeError('不支持的漫画图片格式');
  }
  return `${String(zeroBasedIndex + 1).padStart(UPLOAD_LIMITS.MANGA_PAGE_PAD_LENGTH, '0')}.${ext}`;
};

/** 0-based 序号转 1-based 小说插图无后缀 stem（如 0 -> placeholder_1）。 */
export const formatNovelImageStem = (zeroBasedIndex: number): string => {
  assertValidZeroBasedIndex(zeroBasedIndex);
  return `placeholder_${zeroBasedIndex + 1}`;
};

/** 0-based 序号转 1-based 小说插图文件名（如 0 -> placeholder_1.webp）。 */
export const formatNovelImageName = (
  zeroBasedIndex: number,
  ext: NovelImageAllowedExt = 'webp',
): string => {
  if (!isAllowedNovelImageExt(ext)) {
    throw new RangeError('不支持的小说插图格式');
  }
  return `${formatNovelImageStem(zeroBasedIndex)}.${ext}`;
};
