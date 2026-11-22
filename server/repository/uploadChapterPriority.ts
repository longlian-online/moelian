import { z } from 'zod';

const manifestPriority = z.object({ chapterPriority: z.number().int() });

export function getReservedChapterPriority(entry: { no: number; files: unknown }) {
  // 首个文件保存章节排序，文件清单校验会忽略这个内部字段。
  const file = Array.isArray(entry.files) ? entry.files[0] : undefined;
  const parsed = manifestPriority.safeParse(file);
  return parsed.success ? parsed.data.chapterPriority : entry.no * 10;
}
