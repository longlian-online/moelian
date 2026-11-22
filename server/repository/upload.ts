import { uuidv7 } from 'uuidv7';

import { RepositoryConflict } from '~/server/types/repository_error';
import type { UploadBatchCreateReq } from '~/shared/dto/admin/upload';
import { UploadManifestFiles } from '~/shared/dto/admin/upload';

import { getReservedChapterPriority } from './uploadChapterPriority';

/** 事务内检测到的冲突原因，由 service 层翻译成业务异常。 */
export type UploadConflict =
  | 'WORK_NOT_FOUND'
  | 'REQUEST_MISMATCH'
  | 'TITLE_REPEAT'
  | 'TARGET_NOT_FOUND'
  | 'RESERVED'
  | 'NOT_OWNER'
  | 'ENTRY_NOT_FOUND'
  | 'EXPIRED'
  | 'CONTENT_CHANGED'
  | 'FOREIGN_PRODUCT'
  | 'CANDIDATE_CLAIMED';

const include = { Chapters: { orderBy: { id: 'asc' as const } } };
const conflict = (reason: UploadConflict) => new RepositoryConflict(reason);
export const getBatch = async (id: string) => {
  const batch = await useDB().uploadBatch.findUnique({
    where: { id },
    include,
  });
  if (!batch) return null;
  const { Chapters, ...record } = batch;
  return { ...record, chapters: Chapters };
};
export type UploadBatchRecord = NonNullable<Awaited<ReturnType<typeof getBatch>>>;
const lease = () => new Date(Date.now() + 24 * 60 * 60 * 1000);
export const touchBatch = async (id: string, ownerId: number) => {
  const result = await useDB().uploadBatch.updateMany({
    where: {
      id,
      owner_id: ownerId,
      status: 'Pending',
      expires_at: { gt: new Date() },
    },
    data: { expires_at: lease() },
  });
  return result.count === 1;
};

/** 在作品锁内预留章节标题和编号，同一请求 ID 可幂等重试。 */
export const createBatch = async (data: UploadBatchCreateReq, ownerId: number) =>
  useDB().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Work" WHERE id=${data.workId} FOR UPDATE`;
    const work = await tx.work.findFirst({
      where: {
        id: data.workId,
        deleted_at: null,
        content_type: data.contentType,
      },
    });
    if (!work) throw conflict('WORK_NOT_FOUND');
    const existing = await tx.uploadBatch.findUnique({
      where: {
        owner_id_request_id: { owner_id: ownerId, request_id: data.requestId },
      },
      include,
    });
    if (existing) {
      const same =
        existing.work_id === data.workId &&
        existing.content_type === data.contentType &&
        JSON.stringify(
          existing.Chapters.map((c) => ({
            clientId: c.client_id,
            title: c.title,
            chapterId: c.target_chapter_id ?? undefined,
            files: UploadManifestFiles.parse(c.files),
          })),
        ) === JSON.stringify(data.chapters);
      if (!same) throw conflict('REQUEST_MISMATCH');
      return { id: existing.id };
    }
    const titles = data.chapters.map((c) => c.title);
    const current = await tx.chapter.findMany({
      where: { work_id: work.id, deleted_at: null, title: { in: titles } },
    });
    // 一次取回全部替换目标，校验和预留编号复用同一份结果，缩短作品锁持有时间。
    const targetIds = data.chapters.flatMap((c) => (c.chapterId ? [c.chapterId] : []));
    const targets = new Map(
      (targetIds.length
        ? await tx.chapter.findMany({
            where: {
              id: { in: targetIds },
              work_id: work.id,
              content_type: data.contentType,
              deleted_at: null,
            },
          })
        : []
      ).map((c) => [c.id, c]),
    );
    for (const chapter of data.chapters) {
      if (current.some((c) => c.title === chapter.title && c.id !== chapter.chapterId))
        throw conflict('TITLE_REPEAT');
      if (chapter.chapterId && !targets.has(chapter.chapterId)) throw conflict('TARGET_NOT_FOUND');
    }
    const reservations = await tx.uploadBatchChapter.findMany({
      where: {
        chapter_id: null,
        Batch: {
          work_id: work.id,
          status: 'Pending',
          expires_at: { gt: new Date() },
        },
      },
    });
    if (
      reservations.some(
        (c) =>
          titles.includes(c.title) ||
          (c.target_chapter_id !== null &&
            data.chapters.some((d) => d.chapterId === c.target_chapter_id)),
      )
    )
      throw conflict('RESERVED');
    const aggregate = await tx.chapter.aggregate({
      where: { work_id: work.id, deleted_at: null },
      _max: { no: true, priority: true },
    });
    let no = Math.max(aggregate._max.no ?? 0, ...reservations.map((c) => c.no));
    let priority = Math.max(
      aggregate._max.priority ?? 0,
      ...reservations.map(getReservedChapterPriority),
    );
    const id = uuidv7();
    await tx.uploadBatch.create({
      data: {
        id,
        request_id: data.requestId,
        owner_id: ownerId,
        work_id: work.id,
        content_type: data.contentType,
        expires_at: lease(),
        Chapters: {
          create: data.chapters.map((chapter) => {
            const target = chapter.chapterId ? targets.get(chapter.chapterId) : undefined;
            const chapterPriority = target ? target.priority : (priority += 10);
            return {
              client_id: chapter.clientId,
              title: chapter.title,
              no: target?.no ?? ++no,
              target_chapter_id: chapter.chapterId ?? null,
              original_product_id: target?.product_id ?? null,
              original_content_id: target?.content_id ?? null,
              prefix: `UploadStaging/${id}/${chapter.clientId}/`,
              files: target
                ? chapter.files
                : chapter.files.map((file, index) =>
                    index === 0 ? { ...file, chapterPriority } : file,
                  ),
            };
          }),
        },
      },
    });
    return { id };
  });

/** 原子启用正式产物并创建或替换章节。 */
export const completeChapter = async (
  id: string,
  clientId: string,
  ownerId: number,
  candidateId: number,
) =>
  useDB().$transaction(async (tx) => {
    const before = await tx.uploadBatch.findUnique({ where: { id } });
    if (!before || before.owner_id !== ownerId) throw conflict('NOT_OWNER');
    await tx.$queryRaw`SELECT id FROM "Work" WHERE id=${before.work_id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "UploadBatch" WHERE id=${id} FOR UPDATE`;
    const batch = await tx.uploadBatch.findUnique({ where: { id }, include });
    const entry = batch?.Chapters.find((c) => c.client_id === clientId);
    if (!batch || !entry) throw conflict('ENTRY_NOT_FOUND');
    if (entry.chapter_id !== null) return entry.chapter_id;
    if (batch.status !== 'Pending' || batch.expires_at <= new Date()) throw conflict('EXPIRED');
    const work = await tx.work.findFirst({
      where: {
        id: batch.work_id,
        deleted_at: null,
        content_type: batch.content_type,
      },
    });
    if (!work) throw conflict('WORK_NOT_FOUND');
    if (entry.target_chapter_id)
      await tx.$queryRaw`SELECT id FROM "Chapter" WHERE id=${entry.target_chapter_id} FOR UPDATE`;
    const target = entry.target_chapter_id
      ? await tx.chapter.findFirst({
          where: {
            id: entry.target_chapter_id,
            work_id: work.id,
            deleted_at: null,
            content_type: batch.content_type,
          },
        })
      : null;
    if (
      entry.target_chapter_id &&
      (!target ||
        target.product_id !== entry.original_product_id ||
        target.content_id !== entry.original_content_id)
    )
      throw conflict('CONTENT_CHANGED');
    if (
      !target &&
      (await tx.chapter.count({
        where: {
          work_id: work.id,
          deleted_at: null,
          title: entry.title,
        },
      }))
    )
      throw conflict('TITLE_REPEAT');
    const files = UploadManifestFiles.parse(entry.files);
    const candidate = await tx.resource.findFirst({
      where: { id: candidateId, status: 'Disable', cleanup_claimed_at: null },
    });
    const expectedPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-`;
    if (
      !candidate ||
      !candidate.key.startsWith(expectedPrefix) ||
      candidate.size !== files.reduce((sum, f) => sum + f.size, 0)
    )
      throw conflict('FOREIGN_PRODUCT');
    const activated = await tx.resource.updateMany({
      where: { id: candidateId, status: 'Disable', cleanup_claimed_at: null },
      data: { status: 'Enable' },
    });
    if (activated.count !== 1) throw conflict('CANDIDATE_CLAIMED');
    const product = { id: candidateId };
    const content = {
      title: target?.title ?? entry.title,
      product_id: product.id,
      content_id: null,
      uploader_id: ownerId,
      total_page: batch.content_type === 'Manga' ? files.length : null,
    };
    const chapter = target
      ? await tx.chapter.update({ where: { id: target.id }, data: content })
      : await tx.chapter.create({
          data: {
            ...content,
            biz_no: uuidv7(),
            work_id: work.id,
            content_type: batch.content_type,
            no: entry.no,
            priority: getReservedChapterPriority(entry),
            status: 'Disable',
          },
        });
    const oldIds = [target?.product_id, target?.content_id].filter(
      (value): value is number => typeof value === 'number',
    );
    if (oldIds.length)
      await tx.resource.updateMany({
        where: { id: { in: oldIds } },
        data: { status: 'Disable', updated_at: new Date() },
      });
    await tx.uploadBatchChapter.update({
      where: { id: entry.id },
      data: { chapter_id: chapter.id },
    });
    const remaining = await tx.uploadBatchChapter.count({
      where: { batch_id: id, chapter_id: null },
    });
    if (!remaining)
      await tx.uploadBatch.update({
        where: { id },
        data: { status: 'Completed' },
      });
    return chapter.id;
  });

/** 标记超时批次，并找出已度过旧签名缓冲期的暂存目录。 */
export const expireBatches = async () => {
  await useDB().uploadBatch.updateMany({
    where: { status: 'Pending', expires_at: { lt: new Date() } },
    data: { status: 'Expired' },
  });
  return useDB().uploadBatch.findMany({
    where: {
      status: { in: ['Expired', 'Completed'] },
      cleaned_at: null,
      expires_at: { lt: new Date(Date.now() - 10 * 60 * 1000) },
    },
    include,
  });
};
export const markBatchCleaned = async (id: string) => {
  await useDB().uploadBatch.update({
    where: { id },
    data: { cleaned_at: new Date() },
  });
};
export const createProductCandidate = async (
  type: 'Manga' | 'Novel',
  prefix: string,
  size: number,
) => {
  const resource = await useDB().resource.create({
    data: {
      type: type === 'Manga' ? 'ExtractManga' : 'ExtractNovel',
      key: prefix,
      name: prefix,
      ext: '',
      size,
      status: 'Disable',
    },
  });
  return resource.id;
};
export const touchProductCandidate = async (id: number) => {
  const result = await useDB().resource.updateMany({
    where: { id, status: 'Disable', cleanup_claimed_at: null },
    data: { updated_at: new Date() },
  });
  if (result.count !== 1) throw conflict('CANDIDATE_CLAIMED');
};

export const cancelBatch = async (workId: number, requestId: string, ownerId: number) =>
  useDB().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Work" WHERE id=${workId} FOR UPDATE`;
    const batch = await tx.uploadBatch.findUnique({
      where: {
        owner_id_request_id: { owner_id: ownerId, request_id: requestId },
      },
    });
    if (batch && batch.work_id !== workId) throw conflict('NOT_OWNER');
    if (batch?.status === 'Pending')
      await tx.uploadBatch.update({
        where: { id: batch.id },
        data: { status: 'Expired', expires_at: new Date() },
      });
    return { cancelled: true };
  });
