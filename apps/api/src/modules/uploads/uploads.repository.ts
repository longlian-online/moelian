import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { UploadManifestFilesSchema } from '@moelian/contracts/admin';
import type { AdminUploadBatchCreateBody } from '@moelian/contracts/admin';
import type { ContentType, DbClient, UploadBatch, UploadBatchChapter } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { getReservedChapterPriority } from './upload-priority.helper.ts';

const BATCH_LEASE_MS = 24 * 60 * 60 * 1000;
const STAGING_CLEANUP_GRACE_MS = 10 * 60 * 1000;

const batchInclude = {
  Chapters: {
    orderBy: { id: 'asc' as const },
  },
};

export interface UploadBatchRecord extends UploadBatch {
  readonly chapters: Array<UploadBatchChapter>;
}

export interface ExpiredUploadBatchRecord extends UploadBatch {
  readonly Chapters: Array<UploadBatchChapter>;
}

const nextLeaseExpiry = (): Date => new Date(Date.now() + BATCH_LEASE_MS);

@Injectable()
export class UploadsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async getBatch(id: string): Promise<UploadBatchRecord | null> {
    const batch = await this.db.uploadBatch.findUnique({
      where: { id },
      include: batchInclude,
    });
    if (!batch) return null;
    const { Chapters, ...record } = batch;
    return { ...record, chapters: Chapters };
  }

  async touchBatch(id: string, ownerId: number): Promise<boolean> {
    const result = await this.db.uploadBatch.updateMany({
      where: {
        id,
        owner_id: ownerId,
        status: 'Pending',
        expires_at: { gt: new Date() },
      },
      data: { expires_at: nextLeaseExpiry() },
    });
    return result.count === 1;
  }

  /** 在作品锁内预留章节标题和编号，同一请求 ID 可幂等重试。 */
  async createBatch(
    data: AdminUploadBatchCreateBody,
    ownerId: number,
  ): Promise<{ readonly id: string }> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${data.workId} FOR UPDATE`;

      const work = await tx.work.findFirst({
        where: {
          id: data.workId,
          deleted_at: null,
          content_type: data.contentType,
        },
      });
      if (!work) {
        throw new AppDomainError('NOT_FOUND', '目标作品不存在');
      }

      const existing = await tx.uploadBatch.findUnique({
        where: {
          owner_id_request_id: { owner_id: ownerId, request_id: data.requestId },
        },
        include: batchInclude,
      });
      if (existing) {
        const same =
          existing.work_id === data.workId &&
          existing.content_type === data.contentType &&
          JSON.stringify(
            existing.Chapters.map((chapter) => ({
              clientId: chapter.client_id,
              title: chapter.title,
              chapterId: chapter.target_chapter_id ?? undefined,
              files: UploadManifestFilesSchema.parse(chapter.files),
            })),
          ) === JSON.stringify(data.chapters);
        if (!same) {
          throw new AppDomainError('REQUEST_ID_CONFLICT', '同一请求标识对应的上传清单不同');
        }
        return { id: existing.id };
      }

      const titles = data.chapters.map((chapter) => chapter.title);
      const current = await tx.chapter.findMany({
        where: { work_id: work.id, deleted_at: null, title: { in: titles } },
      });

      // 一次取回全部替换目标，校验和预留编号复用同一份结果，缩短作品锁持有时间。
      const targetIds = data.chapters.flatMap((chapter) =>
        chapter.chapterId !== undefined ? [chapter.chapterId] : [],
      );
      const targets = new Map(
        (targetIds.length > 0
          ? await tx.chapter.findMany({
              where: {
                id: { in: targetIds },
                work_id: work.id,
                content_type: data.contentType,
                deleted_at: null,
              },
            })
          : []
        ).map((chapter) => [chapter.id, chapter]),
      );

      for (const chapter of data.chapters) {
        if (current.some((item) => item.title === chapter.title && item.id !== chapter.chapterId)) {
          throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
        }
        if (chapter.chapterId !== undefined && !targets.has(chapter.chapterId)) {
          throw new AppDomainError('NOT_FOUND', '替换的目标章节不存在');
        }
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
          (reservation) =>
            titles.includes(reservation.title) ||
            (reservation.target_chapter_id !== null &&
              data.chapters.some((chapter) => chapter.chapterId === reservation.target_chapter_id)),
        )
      ) {
        throw new AppDomainError('CHAPTER_UPLOADING', '章节已在另一个上传批次中');
      }

      const aggregate = await tx.chapter.aggregate({
        where: { work_id: work.id, deleted_at: null },
        _max: { no: true, priority: true },
      });
      let no = Math.max(aggregate._max.no ?? 0, ...reservations.map((item) => item.no));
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
          expires_at: nextLeaseExpiry(),
          Chapters: {
            create: data.chapters.map((chapter) => {
              const target =
                chapter.chapterId !== undefined ? targets.get(chapter.chapterId) : undefined;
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
  }

  /**
   * 原子启用正式产物并创建或替换章节。
   * 严格保持锁顺序：Work FOR UPDATE -> UploadBatch FOR UPDATE -> Chapter FOR UPDATE。
   */
  async completeChapter(
    id: string,
    clientId: string,
    ownerId: number,
    candidateId: number,
  ): Promise<number> {
    return this.db.$transaction(async (tx) => {
      const before = await tx.uploadBatch.findUnique({ where: { id } });
      if (!before || before.owner_id !== ownerId) {
        throw new AppDomainError('FORBIDDEN', '无权操作该上传批次');
      }

      await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${before.work_id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "UploadBatch" WHERE id = ${id} FOR UPDATE`;

      const batch = await tx.uploadBatch.findUnique({ where: { id }, include: batchInclude });
      const entry = batch?.Chapters.find((chapter) => chapter.client_id === clientId);
      if (!batch || !entry) {
        throw new AppDomainError('NOT_FOUND', '上传章节条目不存在');
      }
      if (entry.chapter_id !== null) {
        return entry.chapter_id;
      }
      if (batch.status !== 'Pending' || batch.expires_at <= new Date()) {
        throw new AppDomainError('UPLOAD_BATCH_EXPIRED');
      }

      const work = await tx.work.findFirst({
        where: {
          id: batch.work_id,
          deleted_at: null,
          content_type: batch.content_type,
        },
      });
      if (!work) {
        throw new AppDomainError('NOT_FOUND', '目标作品不存在');
      }

      if (entry.target_chapter_id !== null) {
        await tx.$queryRaw`SELECT id FROM "Chapter" WHERE id = ${entry.target_chapter_id} FOR UPDATE`;
      }

      const target =
        entry.target_chapter_id !== null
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
        entry.target_chapter_id !== null &&
        (!target ||
          target.product_id !== entry.original_product_id ||
          target.content_id !== entry.original_content_id)
      ) {
        throw new AppDomainError('UPLOAD_STATE_CONFLICT', '章节内容已变更，请重新创建上传批次');
      }

      if (
        !target &&
        (await tx.chapter.count({
          where: {
            work_id: work.id,
            deleted_at: null,
            title: entry.title,
          },
        })) > 0
      ) {
        throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
      }

      const files = UploadManifestFilesSchema.parse(entry.files);
      const candidate = await tx.resource.findFirst({
        where: { id: candidateId, status: 'Disable', cleanup_claimed_at: null },
      });
      const expectedPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-`;
      const expectedSize = files.reduce((sum, file) => sum + file.size, 0);
      if (
        !candidate ||
        !candidate.key.startsWith(expectedPrefix) ||
        candidate.size !== expectedSize
      ) {
        throw new AppDomainError('UPLOAD_STATE_CONFLICT', '上传产物不属于当前批次');
      }

      const activated = await tx.resource.updateMany({
        where: { id: candidateId, status: 'Disable', cleanup_claimed_at: null },
        data: { status: 'Enable' },
      });
      if (activated.count !== 1) {
        throw new AppDomainError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
      }

      const content = {
        title: target?.title ?? entry.title,
        product_id: candidateId,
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
      if (oldIds.length > 0) {
        await tx.resource.updateMany({
          where: { id: { in: oldIds } },
          data: { status: 'Disable', updated_at: new Date() },
        });
      }

      await tx.uploadBatchChapter.update({
        where: { id: entry.id },
        data: { chapter_id: chapter.id },
      });

      const remaining = await tx.uploadBatchChapter.count({
        where: { batch_id: id, chapter_id: null },
      });
      if (remaining === 0) {
        await tx.uploadBatch.update({
          where: { id },
          data: { status: 'Completed' },
        });
      }

      return chapter.id;
    });
  }

  /** 标记超时批次，并找出已度过旧签名缓冲期的待清理暂存目录批次。 */
  async expireBatches(): Promise<Array<ExpiredUploadBatchRecord>> {
    const now = new Date();
    await this.db.uploadBatch.updateMany({
      where: { status: 'Pending', expires_at: { lt: now } },
      data: { status: 'Expired' },
    });
    return this.db.uploadBatch.findMany({
      where: {
        status: { in: ['Expired', 'Completed'] },
        cleaned_at: null,
        expires_at: { lt: new Date(now.getTime() - STAGING_CLEANUP_GRACE_MS) },
      },
      include: batchInclude,
    });
  }

  async markBatchCleaned(id: string): Promise<void> {
    await this.db.uploadBatch.update({
      where: { id },
      data: { cleaned_at: new Date() },
    });
  }

  async createProductCandidate(
    contentType: ContentType,
    prefix: string,
    size: number,
  ): Promise<number> {
    const resource = await this.db.resource.create({
      data: {
        type: contentType === 'Manga' ? 'ExtractManga' : 'ExtractNovel',
        key: prefix,
        name: prefix,
        ext: '',
        size,
        status: 'Disable',
      },
    });
    return resource.id;
  }

  async touchProductCandidate(id: number): Promise<void> {
    const result = await this.db.resource.updateMany({
      where: { id, status: 'Disable', cleanup_claimed_at: null },
      data: { updated_at: new Date() },
    });
    if (result.count !== 1) {
      throw new AppDomainError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  async cancelBatch(
    workId: number,
    requestId: string,
    ownerId: number,
  ): Promise<{ readonly cancelled: boolean }> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${workId} FOR UPDATE`;
      const batch = await tx.uploadBatch.findUnique({
        where: {
          owner_id_request_id: { owner_id: ownerId, request_id: requestId },
        },
      });
      if (batch && batch.work_id !== workId) {
        throw new AppDomainError('FORBIDDEN', '无权取消其他作品的上传批次');
      }
      if (batch?.status === 'Pending') {
        await tx.uploadBatch.update({
          where: { id: batch.id },
          data: { status: 'Expired', expires_at: new Date() },
        });
      }
      return { cancelled: true };
    });
  }
}
