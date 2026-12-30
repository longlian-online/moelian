/**
 * 文件名归一化、操作系统垃圾文件过滤与自然排序工具模块。
 * 供扁平导入器与核心层统一处理 macOS/Windows 噪音文件及跨平台 NFC 编码。
 */

export const OS_JUNK_FILE_NAMES = ['.ds_store', 'thumbs.db', 'desktop.ini'] as const;
export const OS_JUNK_DIR_NAMES = ['__macosx'] as const;
export const DEFAULT_FALLBACK_TITLE = '未命名章节';
export const LINE_BREAK_PATTERN = /\r\n|\r/g;

const OS_JUNK_FILE_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_FILE_NAMES);
const OS_JUNK_DIR_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_DIR_NAMES);
const NATURAL_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'variant' });

/** 将文件名归一化为 Unicode NFC 形式，消除 macOS NFD 分解字符差异。 */
export const normalizeUnicodeName = (value: string): string => value.normalize('NFC');

/** 判断单个文件名是否为系统噪音（.DS_Store、Thumbs.db、desktop.ini 或 ._ 前缀）。 */
export const isOsJunkFileName = (fileName: string): boolean => {
  const baseName = fileName.replaceAll('\\', '/').split('/').at(-1) ?? fileName;
  const lowered = baseName.trim().toLowerCase();
  if (lowered.length === 0) {
    return true;
  }
  if (OS_JUNK_FILE_NAME_SET.has(lowered)) {
    return true;
  }
  return lowered.startsWith('._');
};

/** 判断完整路径是否命中 __MACOSX 目录或末尾系统噪音文件名。 */
export const isOsJunkPath = (rawPath: string): boolean => {
  const segments = rawPath.replaceAll('\\', '/').split('/');
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]?.trim();
    if (!segment) {
      continue;
    }
    const lowered = segment.toLowerCase();
    if (OS_JUNK_DIR_NAME_SET.has(lowered)) {
      return true;
    }
    if (index === segments.length - 1 && isOsJunkFileName(segment)) {
      return true;
    }
  }
  return false;
};

/** 按中文区域数字感知自然序比较两个名称（先归一化 NFC，确保 2 排在 10 前）。 */
export const compareNatural = (left: string, right: string): number =>
  NATURAL_COLLATOR.compare(normalizeUnicodeName(left), normalizeUnicodeName(right));

/** 按 Unicode 码点上限安全截断字符串，避免拆断代理对（如 emoji）。 */
export const truncateSafe = (input: string, maxCodePoints: number): string => {
  if (maxCodePoints <= 0) {
    return '';
  }
  let count = 0;
  let end = 0;
  for (const ch of input) {
    if (count >= maxCodePoints) {
      return input.slice(0, end);
    }
    count += 1;
    end += ch.length;
  }
  return input;
};
