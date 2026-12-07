import {
  AdminResourceUploadType,
  ContentType,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  ResourceType,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
  UPLOAD_STAGING_PREFIX,
} from '@moelian/contracts/common';
import type { MangaAllowedExt, NovelImageAllowedExt } from '@moelian/contracts/common';

export {
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
} from '@moelian/contracts/common';

const INVALID_STORAGE_PATH_MESSAGE = '非法对象存储路径';
const ADMIN_RESOURCE_UPLOAD_TYPE_SET: ReadonlySet<string> = new Set(
  Object.values(AdminResourceUploadType),
);

const extractBaseName = (keyOrName: string): string =>
  keyOrName
    .replaceAll('\\', '/')
    .split('/')
    .findLast((segment) => segment.length > 0) ?? '';

const assertSafeSegments = (segments: ReadonlyArray<string>): void => {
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

const assertValidIdentifier = (value: string, label: string): void => {
  if (!UPLOAD_IDENTIFIER_PATTERN.test(value)) {
    throw new RangeError(`无效的${label}`);
  }
};

const assertValidZeroBasedIndex = (zeroBasedIndex: number): void => {
  if (
    !Number.isSafeInteger(zeroBasedIndex) ||
    zeroBasedIndex < 0 ||
    zeroBasedIndex >= UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER
  ) {
    throw new RangeError('文件序号超出允许范围');
  }
};

const extractResourcePrefix = (
  resourceType: typeof ResourceType.ExtractManga | typeof ResourceType.ExtractNovel,
  ownerKey: string,
  token: string,
): string => {
  assertValidIdentifier(ownerKey, '资源归属标识');
  assertValidIdentifier(token, '资源令牌');
  return `${resourceType}/${ownerKey}/${token}/`;
};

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

export const normalizeStorageKey = (rawKey: string): string => {
  const trimmed = rawKey.startsWith('/') ? rawKey.slice(1) : rawKey;
  if (trimmed.length === 0 || trimmed.endsWith('/')) {
    throw new RangeError(INVALID_STORAGE_PATH_MESSAGE);
  }
  const segments = trimmed.split('/');
  assertSafeSegments(segments);
  return segments.join('/');
};

export const normalizeStoragePrefix = (rawPrefix: string): string => {
  const withoutLeading = rawPrefix.startsWith('/') ? rawPrefix.slice(1) : rawPrefix;
  const withoutTrailing = withoutLeading.endsWith('/')
    ? withoutLeading.slice(0, -1)
    : withoutLeading;
  const segments = withoutTrailing.split('/');
  assertSafeSegments(segments);
  return `${segments.join('/')}/`;
};

export const isStagingPrefix = (prefix: string): boolean => {
  try {
    const normalized = normalizeStoragePrefix(prefix);
    // 排除根暂存目录本身，防止清理守护误删全部暂存单元
    return (
      normalized.startsWith(UPLOAD_STAGING_PREFIX) &&
      normalized.length > UPLOAD_STAGING_PREFIX.length
    );
  } catch {
    return false;
  }
};

export const stagingPrefix = (unitId: string): string => {
  assertValidIdentifier(unitId, '暂存单元标识');
  return `${UPLOAD_STAGING_PREFIX}${unitId}/`;
};

export const stagingObjectKey = (unitId: string, storageName: string): string => {
  if (
    storageName.length > UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH ||
    !UPLOAD_FILE_NAME_PATTERN.test(storageName)
  ) {
    throw new RangeError('无效的暂存文件名');
  }
  return `${stagingPrefix(unitId)}${storageName}`;
};

export const extractMangaPrefix = (ownerKey: string, token: string): string =>
  extractResourcePrefix(ResourceType.ExtractManga, ownerKey, token);

export const extractNovelPrefix = (ownerKey: string, token: string): string =>
  extractResourcePrefix(ResourceType.ExtractNovel, ownerKey, token);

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
