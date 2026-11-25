const MANGA_IMAGE_REGEX = /\.(?:png|jpe?g|webp|bmp|avif)$/i;

export const naturalFileOrder = (a: string, b: string) =>
  a.localeCompare(b, 'zh-CN', { numeric: true }) || a.localeCompare(b);
export const mangaTargetName = (index: number) => `${String(index + 1).padStart(6, '0')}.webp`;
export const isMangaImage = (name: string) => MANGA_IMAGE_REGEX.test(name);
export const validateImportChapters = (
  chapters: Array<{
    title: string;
    files: Array<{ name: string; size: number }>;
  }>,
) => {
  if (!chapters.length) throw Error('请选择文件');
  if (chapters.length > 100) throw Error('单次最多100个章节');
  const files = chapters.flatMap((c) => c.files);
  if (files.length > 10000 || files.reduce((sum, f) => sum + f.size, 0) > 2147483647)
    throw Error('单批次不能超过2GB或10000个文件');
  const titles = new Set<string>();
  for (const chapter of chapters) {
    if (chapter.files.some((f) => f.name === 'index.json' && f.size > 10 * 1024 * 1024))
      throw Error('小说索引不能超过10MB');
    const title = chapter.title.trim();
    if (!title || title.length > 128) throw Error('章节标题不能为空且不能超过128个字符');
    if (titles.has(title)) throw Error(`章节标题重复：${title}`);
    titles.add(title);
    if (chapter.files.length > 1000) throw Error('单章节最多1000个输出文件');
    if (
      chapter.files.some(
        (f) => !Number.isSafeInteger(f.size) || f.size > 50 * 1024 * 1024 || f.size <= 0,
      )
    )
      throw Error('文件大小无效或超过50MB');
    if (!chapter.files.length || chapter.files.some((f) => !f.size))
      throw Error('章节文件不能为空');
    if (new Set(chapter.files.map((f) => f.name)).size !== chapter.files.length)
      throw Error('章节文件名重复');
  }
};
/** 核对恢复文件的名称、大小和指纹，避免续传混入不同版本。 */
export const matchResumeFiles = (
  expected: Array<{ name: string; size: number; hash: string }>,
  actual: Array<{ name: string; size: number; hash: string }>,
) => {
  const map = new Map(actual.map((f) => [f.name, f]));
  if (
    expected.length !== actual.length ||
    expected.some((f) => {
      const value = map.get(f.name);
      return !value || value.size !== f.size || value.hash !== f.hash;
    })
  )
    throw Error('重新选择的文件与原上传批次不匹配，请选择原文件或放弃恢复后新建批次');
  return true;
};
export const digestBlob = async (blob: Blob) => {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
};
export const retryUpload = async (
  action: () => Promise<void>,
  signal: AbortSignal,
  attempts = 3,
  delay = 500,
): Promise<void> => {
  const attempt = async (i: number): Promise<void> => {
    if (i >= attempts) return;
    signal.throwIfAborted();
    try {
      await action();
    } catch (error) {
      signal.throwIfAborted();
      if (i === attempts - 1) throw error;
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(new DOMException('已取消', 'AbortError'));
        };
        const timer = setTimeout(
          () => {
            signal.removeEventListener('abort', abort);
            resolve();
          },
          delay * (i + 1),
        );
        signal.addEventListener('abort', abort, { once: true });
      });
      await attempt(i + 1);
    }
  };
  await attempt(0);
};
export const runConcurrent = async <T>(
  items: Array<T>,
  limit: number,
  action: (item: T) => Promise<void>,
) => {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const currentIndex = index++;
        for (const item of items.slice(currentIndex, currentIndex + 1)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 并发池每个 worker 槽位需串行执行下一个任务以限制并发度
          await action(item);
        }
      }
    }),
  );
};
