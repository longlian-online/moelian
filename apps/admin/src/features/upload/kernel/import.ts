import { NOVEL_INDEX_FILENAME, NOVEL_INDEX_MAX_BYTES } from '@moelian/contracts/common';

const MANGA_ALLOWED_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'avif'] as const;
const MANGA_IMAGE_REGEX = new RegExp(`\\.(?:${MANGA_ALLOWED_EXTS.join('|')})$`, 'i');
export const MANGA_IMAGE_ACCEPT = MANGA_ALLOWED_EXTS.map((ext) => `.${ext}`).join(',');
export const DOCX_EXT_REGEX = /\.docx$/i;

const MANGA_PAGE_PAD_LENGTH = 6;
const MAX_BATCH_BYTES = 2 * 1024 ** 3 - 1;
const MAX_FILES_PER_BATCH = 10_000;
const MAX_FILES_PER_CHAPTER = 1000;

export const MAX_CHAPTER_TITLE_LENGTH = 128;
export const MAX_CHAPTERS_PER_BATCH = 100;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_INPUT_FILE_BYTES = 512 * 1024 * 1024;
// 浏览器端 OffscreenCanvas 串行预处理峰值上限，防止单次导入耗尽标签页内存。
export const MAX_MANGA_PREPROCESS_FILES = 1000;
export const MAX_MANGA_PREPROCESS_BYTES = 1024 * 1024 * 1024;

export interface ImportManifestChapter {
  readonly title: string;
  readonly files: ReadonlyArray<{
    readonly name: string;
    readonly size: number;
  }>;
}

export interface ResumeFileDigest {
  readonly name: string;
  readonly size: number;
  readonly hash: string;
}

export const naturalFileOrder = (a: string, b: string): number =>
  a.localeCompare(b, 'zh-CN', { numeric: true }) || a.localeCompare(b);

export const mangaTargetName = (index: number): string =>
  `${String(index + 1).padStart(MANGA_PAGE_PAD_LENGTH, '0')}.webp`;

export const isMangaImage = (name: string): boolean => MANGA_IMAGE_REGEX.test(name);

export const validateImportChapters = (chapters: ReadonlyArray<ImportManifestChapter>): void => {
  if (chapters.length === 0) {
    throw new Error('请选择文件');
  }
  if (chapters.length > MAX_CHAPTERS_PER_BATCH) {
    throw new Error(`单次最多${MAX_CHAPTERS_PER_BATCH}个章节`);
  }
  const files = chapters.flatMap((chapter) => chapter.files);
  if (
    files.length > MAX_FILES_PER_BATCH ||
    files.reduce((sum, file) => sum + file.size, 0) > MAX_BATCH_BYTES
  ) {
    throw new Error(`单批次不能超过2GB或${MAX_FILES_PER_BATCH}个文件`);
  }
  const titles = new Set<string>();
  for (const chapter of chapters) {
    if (
      chapter.files.some(
        (file) => file.name === NOVEL_INDEX_FILENAME && file.size > NOVEL_INDEX_MAX_BYTES,
      )
    ) {
      throw new Error('小说索引不能超过10MB');
    }
    const title = chapter.title.trim();
    if (title.length === 0 || title.length > MAX_CHAPTER_TITLE_LENGTH) {
      throw new Error(`章节标题不能为空且不能超过${MAX_CHAPTER_TITLE_LENGTH}个字符`);
    }
    if (titles.has(title)) {
      throw new Error(`章节标题重复：${title}`);
    }
    titles.add(title);
    if (chapter.files.length === 0) {
      throw new Error('章节文件不能为空');
    }
    if (chapter.files.length > MAX_FILES_PER_CHAPTER) {
      throw new Error(`单章节最多${MAX_FILES_PER_CHAPTER}个输出文件`);
    }
    if (
      chapter.files.some(
        (file) => !Number.isSafeInteger(file.size) || file.size > MAX_FILE_BYTES || file.size <= 0,
      )
    ) {
      throw new Error('文件大小无效或超过50MB');
    }
    if (new Set(chapter.files.map((file) => file.name)).size !== chapter.files.length) {
      throw new Error('章节文件名重复');
    }
  }
};

export const matchResumeFiles = (
  expected: ReadonlyArray<ResumeFileDigest>,
  actual: ReadonlyArray<ResumeFileDigest>,
): boolean => {
  const actualByName = new Map(actual.map((file) => [file.name, file]));
  if (
    expected.length !== actual.length ||
    expected.some((file) => {
      const candidate = actualByName.get(file.name);
      return (
        candidate === undefined || candidate.size !== file.size || candidate.hash !== file.hash
      );
    })
  ) {
    throw new Error('重新选择的文件与原上传批次不匹配，请选择原文件或放弃恢复后新建批次');
  }
  return true;
};

export const digestBlob = async (blob: Blob): Promise<string> => {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export const retryUpload = async (
  action: () => Promise<void>,
  signal: AbortSignal,
  attempts = 3,
  delay = 500,
  shouldRetry: (error: unknown) => boolean = () => true,
): Promise<void> => {
  const attempt = async (index: number): Promise<void> => {
    if (index >= attempts) {
      return;
    }
    signal.throwIfAborted();
    try {
      await action();
    } catch (error) {
      signal.throwIfAborted();
      if (index === attempts - 1 || !shouldRetry(error)) {
        throw error;
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('已取消', 'AbortError'));
        };
        const timer = setTimeout(
          () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
          delay * (index + 1),
        );
        signal.addEventListener('abort', onAbort, { once: true });
      });
      await attempt(index + 1);
    }
  };
  await attempt(0);
};

export const runConcurrent = async <T>(
  items: ReadonlyArray<T>,
  limit: number,
  action: (item: T) => Promise<void>,
): Promise<void> => {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const currentIndex = cursor;
        cursor += 1;
        for (const item of items.slice(currentIndex, currentIndex + 1)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 并发池每个槽位串行消费下一项以严格限制并发度
          await action(item);
        }
      }
    }),
  );
};
