import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { StorageDirectoryObject } from '#infra/storage/object-storage.service.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { FILE_EXT_PATTERN, UploadManifestFilesSchema } from '@moelian/contracts/admin';
import type {
  AdminUploadBatchCancelOutput,
  AdminUploadBatchCompleteOutput,
  AdminUploadBatchCreateBody,
  AdminUploadBatchCreateOutput,
  AdminUploadBatchView,
  UploadManifestFile,
} from '@moelian/contracts/admin';
import {
  countNovelWords,
  DAY_MS,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexSchema,
} from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient, Prisma } from '@moelian/db';
import { ContentType, UploadBatchStatus } from '@moelian/db';

import { UPLOAD_STAGING_PREFIX } from './uploads.constants.ts';
import { BATCH_INCLUDE, UploadsMapper } from './uploads.mapper.ts';
import type { UploadBatchRecord } from './uploads.mapper.ts';

const BATCH_LEASE_MS = DAY_MS;
const CANDIDATE_LEASE_REFRESH_INTERVAL_MS = 60_000;
const STAGING_CLEANUP_GRACE_MS = 10 * 60 * 1000;

const BATCH_HEADER_SELECT = {
  id: true,
  owner_id: true,
  work_id: true,
  status: true,
} satisfies Prisma.UploadBatchSelect;

const nextLeaseExpiry = (): Date => new Date(Date.now() + BATCH_LEASE_MS);

const lockUploadBatchRow = async (tx: DbTransactionClient, batchId: string): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "UploadBatch" WHERE "id" = ${batchId}::uuid FOR UPDATE`;
};

@Injectable()
export class UploadsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: UploadsMapper,
    private readonly worksService: WorksService,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    private readonly storage: ObjectStorageService,
    private readonly logger: AppLoggerService,
  ) {}

  private async getOwnedBatch(id: string, ownerId: number): Promise<UploadBatchRecord> {
    const batch = await this.db.uploadBatch.findUnique({
      where: { id },
      include: BATCH_INCLUDE,
    });
    if (!batch) {
      throw new AppError('NOT_FOUND', '上传批次不存在');
    }
    if (batch.owner_id !== ownerId) {
      throw new AppError('FORBIDDEN', '无权访问该上传批次');
    }
    return batch;
  }

  private ensurePending(batch: UploadBatchRecord): void {
    if (batch.status !== UploadBatchStatus.Pending || batch.expires_at <= new Date()) {
      throw new AppError('UPLOAD_BATCH_EXPIRED', '上传批次已过期或已完成');
    }
  }

  private async touchBatch(id: string, ownerId: number): Promise<Date | null> {
    const expiresAt = nextLeaseExpiry();
    const result = await this.db.uploadBatch.updateMany({
      where: {
        id,
        owner_id: ownerId,
        status: UploadBatchStatus.Pending,
        expires_at: { gt: new Date() },
      },
      data: { expires_at: expiresAt },
    });
    return result.count === 1 ? expiresAt : null;
  }

  private async findActiveWorkForUpload(
    workId: number,
    contentType: ContentType,
    tx: DbTransactionClient,
  ): Promise<{ readonly id: number } | null> {
    return tx.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        content_type: contentType,
      },
      select: { id: true },
    });
  }

  private async loadChapterCompleteOutput(
    client: DbClient | DbTransactionClient,
    chapterId: number,
  ): Promise<AdminUploadBatchCompleteOutput> {
    const chapter = await client.chapter.findUnique({
      where: { id: chapterId },
      select: { page_count: true, word_count: true },
    });
    return {
      chapterId,
      pageCount: chapter?.page_count ?? null,
      wordCount: chapter?.word_count ?? null,
    };
  }

  async createUploadBatch(
    data: AdminUploadBatchCreateBody,
    ownerId: number,
  ): Promise<AdminUploadBatchCreateOutput> {
    return this.db.$transaction(async (tx) => {
      const locked = await this.worksService.lockWorkInTx(data.workId, tx);
      if (!locked) {
        throw new AppError('NOT_FOUND', '目标作品不存在');
      }

      const work = await this.findActiveWorkForUpload(data.workId, data.contentType, tx);
      if (!work) {
        throw new AppError('NOT_FOUND', '目标作品不存在');
      }

      const existing = await tx.uploadBatch.findUnique({
        where: { owner_id_request_id: { owner_id: ownerId, request_id: data.requestId } },
        include: BATCH_INCLUDE,
      });
      if (existing) {
        const same =
          existing.work_id === data.workId &&
          existing.content_type === data.contentType &&
          JSON.stringify(
            existing.chapters.map((chapter) => ({
              clientId: chapter.client_id,
              title: chapter.title,
              chapterId: chapter.target_chapter_id ?? undefined,
              files: UploadManifestFilesSchema.parse(chapter.files),
            })),
          ) === JSON.stringify(data.chapters);
        if (!same) {
          throw new AppError('REQUEST_ID_CONFLICT', '同一请求标识对应的上传清单不同');
        }
        return { id: existing.id };
      }

      const titles = data.chapters.map((chapter) => chapter.title);
      const current = await tx.chapter.findMany({
        where: {
          work_id: work.id,
          deleted_at: null,
          title: { in: titles },
        },
        select: { id: true, title: true },
      });

      const targetIds = data.chapters.flatMap((chapter) =>
        chapter.chapterId !== undefined ? [chapter.chapterId] : [],
      );
      const targetRows =
        targetIds.length > 0
          ? await tx.chapter.findMany({
              where: {
                id: { in: targetIds },
                work_id: work.id,
                deleted_at: null,
              },
              select: { id: true, sort_order: true, product_id: true },
            })
          : [];
      const targets = new Map(targetRows.map((chapter) => [chapter.id, chapter]));

      for (const chapter of data.chapters) {
        if (current.some((item) => item.title === chapter.title && item.id !== chapter.chapterId)) {
          throw new AppError('CHAPTER_TITLE_CONFLICT');
        }
        if (chapter.chapterId !== undefined && !targets.has(chapter.chapterId)) {
          throw new AppError('NOT_FOUND', '替换的目标章节不存在');
        }
      }

      const reservations = await tx.uploadBatchChapter.findMany({
        where: {
          chapter_id: null,
          batch: {
            work_id: work.id,
            status: UploadBatchStatus.Pending,
            expires_at: { gt: new Date() },
          },
        },
        select: { title: true, target_chapter_id: true, sort_order: true },
      });
      if (
        reservations.some(
          (reservation) =>
            titles.includes(reservation.title) ||
            (reservation.target_chapter_id !== null &&
              data.chapters.some((chapter) => chapter.chapterId === reservation.target_chapter_id)),
        )
      ) {
        throw new AppError('CHAPTER_UPLOADING', '章节已在另一个上传批次中');
      }

      const aggregate = await tx.chapter.aggregate({
        where: { work_id: work.id, deleted_at: null },
        _max: { sort_order: true },
      });
      let sortOrder = Math.max(
        aggregate._max.sort_order ?? 0,
        ...reservations.map((item) => item.sort_order),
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
          chapters: {
            create: data.chapters.map((chapter) => {
              const target =
                chapter.chapterId !== undefined ? targets.get(chapter.chapterId) : undefined;
              const nextOrder = target ? target.sort_order : ++sortOrder;
              return {
                client_id: chapter.clientId,
                title: chapter.title,
                sort_order: nextOrder,
                target_chapter_id: chapter.chapterId ?? null,
                original_product_id: target?.product_id ?? null,
                prefix: `${UPLOAD_STAGING_PREFIX}${id}/${chapter.clientId}/`,
                files: chapter.files,
              };
            }),
          },
        },
      });

      return { id };
    });
  }

  async getUploadBatch(
    id: string,
    ownerId: number,
    clientId?: string,
  ): Promise<AdminUploadBatchView> {
    const batch = await this.getOwnedBatch(id, ownerId);
    const entries = clientId
      ? batch.chapters.filter((chapter) => chapter.client_id === clientId)
      : batch.chapters;
    if (entries.length === 0) {
      throw new AppError('NOT_FOUND', '上传章节条目不存在');
    }

    let expiresAt = batch.expires_at;
    if (batch.status === UploadBatchStatus.Pending) {
      this.ensurePending(batch);
      const nextExpiry = await this.touchBatch(id, ownerId);
      if (!nextExpiry) {
        throw new AppError('UPLOAD_BATCH_EXPIRED');
      }
      expiresAt = nextExpiry;
    }

    const pending =
      batch.status === UploadBatchStatus.Pending
        ? entries.filter((chapter) => chapter.chapter_id === null)
        : [];
    const firstPending = pending[0];
    // 完整视图一次分页列出整个暂存目录，比逐章列目录请求更少；单章视图只列本章目录。
    const objects = firstPending
      ? await this.storage.listDirectoryObjects(
          clientId ? firstPending.prefix : `${UPLOAD_STAGING_PREFIX}${batch.id}/`,
        )
      : [];
    const sizes = new Map(objects.map((object) => [object.key, object.size]));

    const parsedEntries = entries.map((entry) => ({
      entry,
      files: UploadManifestFilesSchema.parse(entry.files).map((file) => {
        const objectKey = `${entry.prefix}${file.name}`;
        const uploaded = entry.chapter_id !== null || sizes.get(objectKey) === file.size;
        return {
          name: file.name,
          size: file.size,
          objectKey,
          uploaded,
          needsUploadUrl: !uploaded && batch.status === UploadBatchStatus.Pending,
        };
      }),
    }));

    const keysToSign = parsedEntries.flatMap(({ files }) =>
      files.filter((file) => file.needsUploadUrl).map((file) => file.objectKey),
    );
    const presignedEntries = await Promise.all(
      keysToSign.map(async (key) => [key, await this.storage.getPresignedUploadUrl(key)] as const),
    );
    const presignedUrls = new Map(presignedEntries);

    const resolvedChapters = parsedEntries.map(({ entry, files }) => ({
      entry,
      files: files.map((file) => ({
        name: file.name,
        size: file.size,
        uploaded: file.uploaded,
        url: file.needsUploadUrl ? (presignedUrls.get(file.objectKey) ?? null) : null,
      })),
    }));

    return this.mapper.toBatchView({ ...batch, expires_at: expiresAt }, resolvedChapters);
  }

  async completeUploadChapter(
    id: string,
    clientId: string,
    ownerId: number,
  ): Promise<AdminUploadBatchCompleteOutput> {
    const batch = await this.getOwnedBatch(id, ownerId);
    const entry = batch.chapters.find((chapter) => chapter.client_id === clientId);
    if (!entry) {
      throw new AppError('NOT_FOUND', '上传章节条目不存在');
    }
    if (entry.chapter_id !== null) {
      return this.loadChapterCompleteOutput(this.db, entry.chapter_id);
    }

    this.ensurePending(batch);
    const touched = await this.touchBatch(id, ownerId);
    if (!touched) {
      throw new AppError('UPLOAD_BATCH_EXPIRED');
    }

    const files = UploadManifestFilesSchema.parse(entry.files);
    const stagingObjects = await this.storage.listDirectoryObjects(entry.prefix);
    await this.validateProduct(entry.prefix, files, batch.content_type, stagingObjects);

    const extractDir = this.resourcesService.resolveExtractResourceType(batch.content_type);
    const finalPrefix = `${extractDir}/${batch.id}/${entry.client_id}-${uuidv7()}/`;
    // 先登记待清理候选产物，进程中断或并发确认落败时仍能由清理任务回收部分复制的文件。
    const candidateId = await this.resourcesService.createProductCandidate(
      batch.content_type,
      finalPrefix,
      files.reduce((sum, file) => sum + file.size, 0),
    );

    let refreshedAt = Date.now();
    const copiedObjects = await this.storage.promoteDirectoryObjects(
      entry.prefix,
      finalPrefix,
      files,
      async () => {
        if (Date.now() - refreshedAt > CANDIDATE_LEASE_REFRESH_INTERVAL_MS) {
          await this.resourcesService.touchProductCandidate(candidateId);
          refreshedAt = Date.now();
        }
      },
    );

    const wordCount = await this.validateProduct(
      finalPrefix,
      files,
      batch.content_type,
      copiedObjects,
    );
    return this.commitUploadedChapter(id, clientId, ownerId, candidateId, wordCount);
  }

  /** 严格保持锁顺序：Work FOR UPDATE -> UploadBatch FOR UPDATE -> Chapter FOR UPDATE。 */
  async commitUploadedChapter(
    id: string,
    clientId: string,
    ownerId: number,
    candidateId: number,
    wordCount: number | null = null,
  ): Promise<AdminUploadBatchCompleteOutput> {
    return this.db.$transaction(async (tx) => {
      const before = await tx.uploadBatch.findUnique({
        where: { id },
        select: BATCH_HEADER_SELECT,
      });
      if (!before || before.owner_id !== ownerId) {
        throw new AppError('FORBIDDEN', '无权操作该上传批次');
      }

      await this.worksService.lockWorkInTx(before.work_id, tx);
      await lockUploadBatchRow(tx, id);

      const batch = await tx.uploadBatch.findUnique({
        where: { id },
        include: BATCH_INCLUDE,
      });
      const entry = batch?.chapters.find((chapter) => chapter.client_id === clientId);
      if (!batch || !entry) {
        throw new AppError('NOT_FOUND', '上传章节条目不存在');
      }
      if (entry.chapter_id !== null) {
        return this.loadChapterCompleteOutput(tx, entry.chapter_id);
      }
      if (batch.status !== UploadBatchStatus.Pending || batch.expires_at <= new Date()) {
        throw new AppError('UPLOAD_BATCH_EXPIRED');
      }

      const work = await this.findActiveWorkForUpload(batch.work_id, batch.content_type, tx);
      if (!work) {
        throw new AppError('NOT_FOUND', '目标作品不存在');
      }

      if (entry.target_chapter_id !== null) {
        await this.chaptersService.lockInTx(tx, entry.target_chapter_id);
      }

      const target =
        entry.target_chapter_id !== null
          ? await tx.chapter.findFirst({
              where: {
                id: entry.target_chapter_id,
                work_id: work.id,
                deleted_at: null,
              },
              select: { id: true, title: true, product_id: true },
            })
          : null;

      if (
        entry.target_chapter_id !== null &&
        (!target || target.product_id !== entry.original_product_id)
      ) {
        throw new AppError('UPLOAD_STATE_CONFLICT', '章节内容已变更，请重新创建上传批次');
      }

      if (
        !target &&
        (await tx.chapter.count({
          where: { work_id: work.id, title: entry.title, deleted_at: null },
        })) > 0
      ) {
        throw new AppError('CHAPTER_TITLE_CONFLICT');
      }

      const files = UploadManifestFilesSchema.parse(entry.files);
      const extractDir = this.resourcesService.resolveExtractResourceType(batch.content_type);
      const expectedPrefix = `${extractDir}/${batch.id}/${entry.client_id}-`;
      const expectedSize = files.reduce((sum, file) => sum + file.size, 0);
      await this.resourcesService.validateAndActivateProductCandidateInTx(
        candidateId,
        expectedPrefix,
        expectedSize,
        tx,
      );

      const pageCount = batch.content_type === ContentType.Manga ? files.length : null;
      const resolvedWordCount = batch.content_type === ContentType.Novel ? wordCount : null;
      const chapter = target
        ? await this.chaptersService.replaceUploadedContentInTx(
            target.id,
            {
              title: target.title,
              product_id: candidateId,
              uploader_id: ownerId,
              page_count: pageCount,
              word_count: resolvedWordCount,
            },
            tx,
          )
        : await this.chaptersService.createUploadedInTx(
            {
              work_id: work.id,
              title: entry.title,
              sort_order: entry.sort_order,
              product_id: candidateId,
              uploader_id: ownerId,
              page_count: pageCount,
              word_count: resolvedWordCount,
            },
            tx,
          );

      await this.resourcesService.releaseInTx([target?.product_id], tx, new Date());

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
          data: { status: UploadBatchStatus.Completed },
        });
      }

      return {
        chapterId: chapter.id,
        pageCount: chapter.page_count,
        wordCount: chapter.word_count,
      };
    });
  }

  async cancelUploadBatch(
    workId: number,
    requestId: string,
    ownerId: number,
  ): Promise<AdminUploadBatchCancelOutput> {
    return this.db.$transaction(async (tx) => {
      await this.worksService.lockWorkInTx(workId, tx);
      const batch = await tx.uploadBatch.findUnique({
        where: { owner_id_request_id: { owner_id: ownerId, request_id: requestId } },
        select: BATCH_HEADER_SELECT,
      });
      if (batch && batch.work_id !== workId) {
        throw new AppError('FORBIDDEN', '无权取消其他作品的上传批次');
      }
      if (batch?.status === UploadBatchStatus.Pending) {
        await tx.uploadBatch.update({
          where: { id: batch.id },
          data: { status: UploadBatchStatus.Cancelled, expires_at: new Date() },
        });
      }
      return { cancelled: true };
    });
  }

  async cleanExpiredUploads(): Promise<number> {
    const now = new Date();
    await this.db.uploadBatch.updateMany({
      where: { status: UploadBatchStatus.Pending, expires_at: { lt: now } },
      data: { status: UploadBatchStatus.Expired },
    });
    const batches = await this.db.uploadBatch.findMany({
      where: {
        status: {
          in: [UploadBatchStatus.Expired, UploadBatchStatus.Completed, UploadBatchStatus.Cancelled],
        },
        cleaned_at: null,
        expires_at: { lt: new Date(now.getTime() - STAGING_CLEANUP_GRACE_MS) },
      },
      include: BATCH_INCLUDE,
    });
    let cleaned = 0;

    for (const batch of batches) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 定时清理按批次顺序回收 COS 与数据库状态，避免并发限流
      const ok = await this.cleanExpiredBatch(batch);
      if (ok) {
        cleaned += 1;
      }
    }

    return cleaned;
  }

  private async cleanExpiredBatch(batch: UploadBatchRecord): Promise<boolean> {
    try {
      for (const chapter of batch.chapters) {
        // 这里只处理临时目录；正式目录由 Resource 的生命周期管理。
        if (!chapter.prefix.startsWith(UPLOAD_STAGING_PREFIX)) continue;
        // oxlint-disable-next-line eslint/no-await-in-loop -- 定时清理按序删除暂存目录，失败时保留批次且避免并发触发对象存储限流
        await this.storage.deleteDirectory(chapter.prefix);
      }
      await this.db.uploadBatch.update({
        where: { id: batch.id },
        data: { cleaned_at: new Date() },
      });
      return true;
    } catch (error: unknown) {
      this.logger.warn('上传批次暂存目录清理失败，将在下次调度重试', {
        batch_id: batch.id,
        error,
      });
      return false;
    }
  }

  private async validateProduct(
    prefix: string,
    files: ReadonlyArray<UploadManifestFile>,
    contentType: ContentType,
    objects: ReadonlyArray<StorageDirectoryObject>,
  ): Promise<number | null> {
    const sizes = new Map(objects.map((object) => [object.key, object.size]));
    if (
      objects.length !== files.length ||
      files.some((file) => sizes.get(`${prefix}${file.name}`) !== file.size)
    ) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', '文件缺失或大小不符，请重试上传');
    }

    if (contentType === ContentType.Novel) {
      const indexFile = files.find((file) => file.name === NOVEL_INDEX_FILENAME);
      if (!indexFile || indexFile.size > NOVEL_INDEX_MAX_BYTES) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', '小说索引过大或缺失');
      }

      const rawText = await this.storage.readTextObject(
        `${prefix}${NOVEL_INDEX_FILENAME}`,
        NOVEL_INDEX_MAX_BYTES,
      );
      if (rawText === null) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', '小说索引过大或缺失');
      }
      let blocks;
      try {
        blocks = NovelIndexSchema.parse(JSON.parse(rawText));
      } catch {
        throw new AppError('UPLOAD_PRODUCT_INVALID', '小说索引格式错误');
      }

      const imageNames = new Set(
        files
          .filter((file) => file.name !== NOVEL_INDEX_FILENAME)
          .map((file) => file.name.replace(FILE_EXT_PATTERN, '')),
      );
      if (blocks.some((block) => block.type === 'img' && !imageNames.has(block.url))) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', '小说索引引用了不存在的插图');
      }

      return countNovelWords(blocks);
    }

    return null;
  }
}
