export const OS_JUNK_FILE_NAMES = ['.ds_store', 'thumbs.db', 'desktop.ini'] as const;
export const OS_JUNK_DIR_NAMES = ['__macosx'] as const;
export const DEFAULT_FALLBACK_TITLE = '未命名章节';
export const LINE_BREAK_PATTERN = /\r\n|\r/g;

const OS_JUNK_FILE_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_FILE_NAMES);
const OS_JUNK_DIR_NAME_SET: ReadonlySet<string> = new Set(OS_JUNK_DIR_NAMES);
const NATURAL_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'variant' });

export const normalizeUnicodeName = (value: string): string => value.normalize('NFC');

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

export const compareNatural = (left: string, right: string): number =>
  NATURAL_COLLATOR.compare(normalizeUnicodeName(left), normalizeUnicodeName(right));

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
