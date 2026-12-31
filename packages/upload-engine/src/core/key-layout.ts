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

const INVALID_STORAGE_PATH_MESSAGE = '非法对象存储路径';
const ADMIN_RESOURCE_UPLOAD_TYPE_SET: ReadonlySet<string> = new Set(
  Object.values(AdminResourceUploadType),
);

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

/**
 * 归一化单个对象存储键，供 COS、本地存储驱动与服务端核验共享同一键名口径。
 *
 * 自动剥离单个前导 `/` 并逐段校验安全性，拒绝空路径、尾随 `/`、空路径段、
 * 反斜杠、空字符以及路径穿越段（`.` / `..`）。
 *
 * @param rawKey 原始存储键（允许带或不带单个前导 `/`）
 * @returns 不含前导 `/` 的规范对象键
 * @throws {RangeError} 当路径为空、以 `/` 结尾或包含非法路径段时抛出
 */
export const normalizeStorageKey = (rawKey: string): string => {
  const trimmed = rawKey.startsWith('/') ? rawKey.slice(1) : rawKey;
  if (trimmed.length === 0 || trimmed.endsWith('/')) {
    throw new RangeError(INVALID_STORAGE_PATH_MESSAGE);
  }
  const segments = trimmed.split('/');
  assertSafeSegments(segments);
  return segments.join('/');
};

/**
 * 归一化对象存储目录前缀，确保前缀始终以单个 `/` 结尾且不含前导 `/`。
 *
 * 用于目录列举、批量删除与对象对账前的键前缀拼装，避免双斜杠或前缀误匹配兄弟目录。
 *
 * @param rawPrefix 原始目录前缀（允许带前导 `/` 或省略尾随 `/`）
 * @returns 规范目录前缀（如 `'ExtractManga/work-12/0195.../'`）
 * @throws {RangeError} 当路径段为空或包含非法字符 / 路径穿越段时抛出
 */
export const normalizeStoragePrefix = (rawPrefix: string): string => {
  const withoutLeading = rawPrefix.startsWith('/') ? rawPrefix.slice(1) : rawPrefix;
  const withoutTrailing = withoutLeading.endsWith('/')
    ? withoutLeading.slice(0, -1)
    : withoutLeading;
  const segments = withoutTrailing.split('/');
  assertSafeSegments(segments);
  return `${segments.join('/')}/`;
};

/**
 * 生成章节产物的不可变对象存储目录前缀。
 *
 * 按内容类型映射至 `ExtractManga/{ownerKey}/{token}/` 或 `ExtractNovel/{ownerKey}/{token}/`。
 * 新建上传、单章替换与在线理图/改字均写入全新 `token` 目录，待原子切外键后再异步回收旧目录。
 *
 * @param ownerKey 资源归属标识（如 `'work-12'`、`'chapter-34'`），须匹配 `UPLOAD_IDENTIFIER_PATTERN`
 * @param token 目录唯一令牌（通常为 UUIDv7），须匹配 `UPLOAD_IDENTIFIER_PATTERN`
 * @returns 以 `/` 结尾的规范目录前缀
 * @throws {RangeError} 当内容类型或标识格式非法时抛出
 */
export const extractChapterPrefix = (
  contentType: ContentType,
  ownerKey: string,
  token: string,
): string => {
  switch (contentType) {
    case ContentType.Manga:
      return extractResourcePrefix(ResourceType.ExtractManga, ownerKey, token);
    case ContentType.Novel:
      return extractResourcePrefix(ResourceType.ExtractNovel, ownerKey, token);
  }
  const exhaustive: never = contentType;
  throw new RangeError(`不支持的内容类型: ${String(exhaustive)}`);
};

/**
 * 生成单图资产对象键（`{kind}/{assetId}.{ext}`），例如 `Cover/0195....webp` 或 `Avatar/0195....webp`。
 *
 * 扩展名会自动去空白并归一化为小写；结果可直接传给对象存储签名或核验原语。
 *
 * @param assetId 资产唯一标识（通常为 UUIDv7），须匹配 `UPLOAD_IDENTIFIER_PATTERN`
 * @param ext 文件扩展名（不含前导 `.`），须位于 `SINGLE_ASSET_ALLOWED_EXTS` 白名单内
 * @throws {RangeError} 当资源类型、标识或扩展名不在允许白名单内时抛出
 */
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

/**
 * 将 0-based 漫画页序格式化为 1-based 六位零填充存储文件名（如 `0` → `'000001.webp'`）。
 *
 * 六位定宽零填充保证对象存储在字典序下与真实阅读页序完全一致。
 *
 * @param zeroBasedIndex 非负安全整数页序（`0` 对应第 1 页）
 * @param ext 输出图片扩展名（默认 `'webp'`），须位于 `MANGA_ALLOWED_EXTS` 白名单内
 * @throws {RangeError} 当页序非非负安全整数或扩展名非法时抛出
 */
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

export const formatNovelImageStem = (zeroBasedIndex: number): string => {
  assertValidZeroBasedIndex(zeroBasedIndex);
  return `placeholder_${zeroBasedIndex + 1}`;
};

export const formatNovelImageName = (
  zeroBasedIndex: number,
  ext: NovelImageAllowedExt = 'webp',
): string => {
  if (!isAllowedNovelImageExt(ext)) {
    throw new RangeError('不支持的小说插图格式');
  }
  return `${formatNovelImageStem(zeroBasedIndex)}.${ext}`;
};
