export const naturalFileOrder = (a: string, b: string) =>
  a.localeCompare(b, 'zh-CN', { numeric: true }) || a.localeCompare(b);
export const mangaTargetName = (index: number) => `${String(index + 1).padStart(6, '0')}.webp`;
export const isMangaImage = (name: string) => /\.(png|jpe?g|webp|bmp|avif)$/i.test(name);
export function validateImportChapters(
  chapters: Array<{
    title: string;
    files: Array<{ name: string; size: number }>;
  }>,
) {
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
}
/** 核对恢复文件的名称、大小和指纹，避免续传混入不同版本。 */
export function matchResumeFiles(
  expected: Array<{ name: string; size: number; hash: string }>,
  actual: Array<{ name: string; size: number; hash: string }>,
) {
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
}
export async function digestBlob(blob: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function retryUpload(
  action: () => Promise<void>,
  signal: AbortSignal,
  attempts = 3,
  delay = 500,
) {
  for (let i = 0; i < attempts; i++) {
    signal.throwIfAborted();
    try {
      await action();
      return;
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
    }
  }
}
export async function runConcurrent<T>(
  items: T[],
  limit: number,
  action: (item: T) => Promise<void>,
) {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const currentIndex = index++;
        for (const item of items.slice(currentIndex, currentIndex + 1)) {
          await action(item);
        }
      }
    }),
  );
}
