import { z } from 'zod';

const FILE_EXT_REGEX = /\.[^.]+$/;
const JSON_EXT_REGEX = /\.json$/i;

export const UploadIdentifier = z.string().regex(/^[\w-]{1,80}$/, '上传标识无效');
const UploadFile = z.object({
  name: z
    .string()
    .max(128)
    .regex(/^[\w-]+\.(webp|png|jpg|jpeg|gif|bmp|avif|json)$/i, '文件名无效'),
  size: z
    .number()
    .int()
    .positive()
    .max(50 * 1024 * 1024, '单文件不能超过50MB'),
});
export const UploadBatchCreateReq = z
  .object({
    requestId: UploadIdentifier,
    workId: z.number().int().positive(),
    contentType: z.enum(['Manga', 'Novel']),
    chapters: z
      .array(
        z.object({
          clientId: UploadIdentifier,
          title: z.string().trim().min(1).max(128),
          chapterId: z.number().int().positive().optional(),
          files: z.array(UploadFile).min(1).max(1000),
        }),
      )
      .min(1)
      .max(100),
  })
  .superRefine((data, ctx) => {
    const titles = new Set<string>(),
      ids = new Set<string>(),
      targets = new Set<number>();
    let totalBytes = 0,
      totalFiles = 0;
    data.chapters.forEach((chapter, index) => {
      const error = (message: string) =>
        ctx.addIssue({ code: 'custom', path: ['chapters', index], message });
      if (titles.has(chapter.title) || ids.has(chapter.clientId)) error('章节标题或标识重复');
      titles.add(chapter.title);
      ids.add(chapter.clientId);
      if (chapter.chapterId) {
        if (targets.has(chapter.chapterId)) error('不能重复替换同一章节');
        targets.add(chapter.chapterId);
      }
      const stems = new Set<string>();
      chapter.files.forEach((file, i) => {
        if (file.name === 'index.json' && file.size > 10 * 1024 * 1024)
          error('小说索引不能超过10MB');
        totalBytes += file.size;
        totalFiles++;
        const stem = file.name.replace(FILE_EXT_REGEX, '').toLowerCase();
        if (stems.has(stem)) error('文件标识重复');
        stems.add(stem);
        if (
          data.contentType === 'Manga' &&
          !['webp', 'png', 'jpg', 'jpeg', 'bmp', 'avif'].some(
            (ext) => file.name === `${String(i + 1).padStart(6, '0')}.${ext}`,
          )
        )
          error('漫画文件必须按页序连续命名');
        if (
          data.contentType === 'Novel' &&
          JSON_EXT_REGEX.test(file.name) &&
          file.name !== 'index.json'
        )
          error('小说只允许 index.json 索引');
      });
      if (data.contentType === 'Novel' && !chapter.files.some((f) => f.name === 'index.json'))
        error('小说缺少 index.json');
    });
    if (totalBytes > 2 * 1024 ** 3 - 1 || totalFiles > 10000)
      ctx.addIssue({
        code: 'custom',
        message: '单批次不能超过2GB或10000个文件',
      });
  });
export type UploadBatchCreateReq = z.infer<typeof UploadBatchCreateReq>;
export type UploadManifestFile = z.infer<typeof UploadFile>;
export const UploadManifestFiles = z.array(UploadFile);
export interface UploadFileView extends UploadManifestFile {
  uploaded: boolean;
  url: string | null;
}
export interface UploadBatchChapterView {
  clientId: string;
  title: string;
  chapterId: number | null;
  files: Array<UploadFileView>;
}
export interface UploadBatchView {
  id: string;
  status: 'Pending' | 'Completed' | 'Expired';
  chapters: Array<UploadBatchChapterView>;
}

export const NovelIndexSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), content: z.string().max(2_000_000) }),
      z.object({
        type: z.literal('img'),
        url: z.string().regex(/^[\w-]+$/),
      }),
    ]),
  )
  .min(1)
  .max(100000);

export const UploadBatchCancelReq = z.object({
  workId: z.number().int().positive(),
  requestId: UploadIdentifier,
});
export type UploadBatchCancelReq = z.infer<typeof UploadBatchCancelReq>;
