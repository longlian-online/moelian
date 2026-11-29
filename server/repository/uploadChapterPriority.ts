import { z } from 'zod';

const manifestPriority = z.object({ chapterPriority: z.number().int() });

export const getReservedChapterPriority = (entry: { no: number; files: unknown }) => {
  // 首个文件保存章节排序，文件清单校验会忽略这个内部字段。
  const files: ReadonlyArray<unknown> = Array.isArray(entry.files) ? entry.files : [];
  const parsed = manifestPriority.safeParse(files[0]);
  return parsed.success ? parsed.data.chapterPriority : entry.no * 10;
};
