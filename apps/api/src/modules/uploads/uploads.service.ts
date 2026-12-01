import { Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { NovelIndexSchema, UploadManifestFilesSchema } from '@moelian/contracts/admin';
import type {
  AdminUploadBatchCancelOutput,
  AdminUploadBatchCompleteOutput,
  AdminUploadBatchCreateBody,
  AdminUploadBatchCreateOutput,
  AdminUploadBatchView,
  UploadManifestFile,
} from '@moelian/contracts/admin';
import type { ContentType } from '@moelian/db';

import { CosService } from '../../infra/cos/cos.service.ts';
import type { CosDirectoryObject } from '../../infra/cos/cos.service.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { ChaptersService } from '../chapters/chapters.service.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import { getReservedChapterPriority } from './upload-priority.helper.ts';
import { UploadsMapper } from './uploads.mapper.ts';
import { UploadsRepository } from './uploads.repository.ts';
import type { ExpiredUploadBatchRecord, UploadBatchRecord } from './uploads.repository.ts';

const FILE_EXT_PATTERN = /\.[^.]+$/;
const BATCH_LEASE_MS = 24 * 60 * 60 * 1000;
const CANDIDATE_LEASE_REFRESH_INTERVAL_MS = 60_000;
const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;

const nextLeaseExpiry = (): Date => new Date(Date.now() + BATCH_LEASE_MS);

@Injectable()
export class UploadsService {
  constructor(
    private readonly repository: UploadsRepository,
    private readonly mapper: UploadsMapper,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    private readonly cos: CosService,
    private readonly logger: AppLoggerService,
  ) {}

  private async getOwnedBatch(id: string, ownerId: number): Promise<UploadBatchRecord> {
    const batch = await this.repository.getBatch(id);
    if (!batch) {
      throw new AppDomainError('NOT_FOUND', '上传批次不存在');
    }
    if (batch.owner_id !== ownerId) {
      throw new AppDomainError('FORBIDDEN', '无权访问该上传批次');
    }
    return batch;
  }

  private ensurePending(batch: UploadBatchRecord): void {
    if (batch.status !== 'Pending' || batch.expires_at <= new Date()) {
      throw new AppDomainError('UPLOAD_BATCH_EXPIRED', '上传批次已过期或已完成');
    }
  }

  /** 在作品锁内预留章节标题和编号，同一请求 ID 可幂等重试。 */
  async createUploadBatch(
    data: AdminUploadBatchCreateBody,
    ownerId: number,
  ): Promise<AdminUploadBatchCreateOutput> {
    return this.repository.runTransaction(async (tx) => {
      await this.repository.lockWork(data.workId, tx);

      const work = await this.repository.findActiveWorkForUpload(data.workId, data.contentType, tx);
      if (!work) {
        throw new AppDomainError('NOT_FOUND', '目标作品不存在');
      }

      const existing = await this.repository.findByOwnerAndRequestId(ownerId, data.requestId, tx);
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
          throw new AppDomainError('REQUEST_ID_CONFLICT', '同一请求标识对应的上传清单不同');
        }
        return { id: existing.id };
      }

      const titles = data.chapters.map((chapter) => chapter.title);
      const current = await this.chaptersService.findActiveByWorkAndTitlesInTx(work.id, titles, tx);

      // 一次取回全部替换目标，校验和预留编号复用同一份结果，缩短作品锁持有时间。
      const targetIds = data.chapters.flatMap((chapter) =>
        chapter.chapterId !== undefined ? [chapter.chapterId] : [],
      );
      const targetRows = await this.chaptersService.findActiveByWorkAndIdsInTx(
        work.id,
        targetIds,
        data.contentType,
        tx,
      );
      const targets = new Map(targetRows.map((chapter) => [chapter.id, chapter]));

      for (const chapter of data.chapters) {
        if (current.some((item) => item.title === chapter.title && item.id !== chapter.chapterId)) {
          throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
        }
        if (chapter.chapterId !== undefined && !targets.has(chapter.chapterId)) {
          throw new AppDomainError('NOT_FOUND', '替换的目标章节不存在');
        }
      }

      const reservations = await this.repository.listPendingReservations(work.id, new Date(), tx);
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

      const { maxNo, maxPriority } = await this.chaptersService.aggregateMaxNoAndPriorityInTx(
        work.id,
        tx,
      );
      let no = Math.max(maxNo, ...reservations.map((item) => item.no));
      let priority = Math.max(maxPriority, ...reservations.map(getReservedChapterPriority));

      const id = uuidv7();
      await this.repository.createBatchRecord(
        {
          id,
          request_id: data.requestId,
          owner_id: ownerId,
          work_id: work.id,
          content_type: data.contentType,
          expires_at: nextLeaseExpiry(),
          chapters: data.chapters.map((chapter) => {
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
        tx,
      );

      return { id };
    });
  }

  /**
   * 返回批次视图并为未上传文件签发地址。
   * 传入 clientId 时只返回该章节：上传中刷新签名只需要当前章节，避免每次列出并签名整个批次。
   */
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
      throw new AppDomainError('NOT_FOUND', '上传章节条目不存在');
    }

    if (batch.status === 'Pending') {
      this.ensurePending(batch);
      const touched = await this.repository.touchBatch(id, ownerId, new Date(), nextLeaseExpiry());
      if (!touched) {
        throw new AppDomainError('UPLOAD_BATCH_EXPIRED');
      }
    }

    const pending =
      batch.status === 'Pending' ? entries.filter((chapter) => chapter.chapter_id === null) : [];
    const firstPending = pending[0];
    // 完整视图一次分页列出整个暂存目录，比逐章列目录请求更少；单章视图只列本章目录。
    const objects = firstPending
      ? await this.cos.listDirectoryObjects(
          clientId ? firstPending.prefix : `UploadStaging/${batch.id}/`,
        )
      : [];
    const sizes = new Map(objects.map((object) => [object.key, object.size]));

    return this.mapper.toBatchView(batch, entries, sizes, (key) =>
      this.cos.getPresignedUploadUrl(key),
    );
  }

  /** 复核暂存清单，在 COS 内复制到独立正式目录，再事务转正提交章节。 */
  async completeUploadChapter(
    id: string,
    clientId: string,
    ownerId: number,
  ): Promise<AdminUploadBatchCompleteOutput> {
    const batch = await this.getOwnedBatch(id, ownerId);
    const entry = batch.chapters.find((chapter) => chapter.client_id === clientId);
    if (!entry) {
      throw new AppDomainError('NOT_FOUND', '上传章节条目不存在');
    }
    if (entry.chapter_id !== null) {
      return { chapterId: entry.chapter_id };
    }

    this.ensurePending(batch);
    const touched = await this.repository.touchBatch(id, ownerId, new Date(), nextLeaseExpiry());
    if (!touched) {
      throw new AppDomainError('UPLOAD_BATCH_EXPIRED');
    }

    const files = UploadManifestFilesSchema.parse(entry.files);
    const stagingObjects = await this.cos.listDirectoryObjects(entry.prefix);
    await this.validateProduct(entry.prefix, files, batch.content_type, stagingObjects);

    const finalPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-${uuidv7()}/`;
    // 先登记待清理候选产物，进程中断或并发确认落败时仍能由清理任务回收部分复制的文件。
    const candidateId = await this.resourcesService.createProductCandidate(
      batch.content_type,
      finalPrefix,
      files.reduce((sum, file) => sum + file.size, 0),
    );

    let refreshedAt = Date.now();
    const copiedObjects = await this.cos.promoteDirectoryObjects(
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

    await this.validateProduct(finalPrefix, files, batch.content_type, copiedObjects);
    const chapterId = await this.commitUploadedChapter(id, clientId, ownerId, candidateId);
    return { chapterId };
  }

  /**
   * 原子启用正式产物并创建或替换章节。
   * 严格保持锁顺序：Work FOR UPDATE -> UploadBatch FOR UPDATE -> Chapter FOR UPDATE。
   */
  async commitUploadedChapter(
    id: string,
    clientId: string,
    ownerId: number,
    candidateId: number,
  ): Promise<number> {
    return this.repository.runTransaction(async (tx) => {
      const before = await this.repository.findBatchHeader(id, tx);
      if (!before || before.owner_id !== ownerId) {
        throw new AppDomainError('FORBIDDEN', '无权操作该上传批次');
      }

      await this.repository.lockWork(before.work_id, tx);
      await this.repository.lockBatch(id, tx);

      const batch = await this.repository.getBatch(id, tx);
      const entry = batch?.chapters.find((chapter) => chapter.client_id === clientId);
      if (!batch || !entry) {
        throw new AppDomainError('NOT_FOUND', '上传章节条目不存在');
      }
      if (entry.chapter_id !== null) {
        return entry.chapter_id;
      }
      if (batch.status !== 'Pending' || batch.expires_at <= new Date()) {
        throw new AppDomainError('UPLOAD_BATCH_EXPIRED');
      }

      const work = await this.repository.findActiveWorkForUpload(
        batch.work_id,
        batch.content_type,
        tx,
      );
      if (!work) {
        throw new AppDomainError('NOT_FOUND', '目标作品不存在');
      }

      if (entry.target_chapter_id !== null) {
        await this.chaptersService.lockChapterInTx(entry.target_chapter_id, tx);
      }

      const target =
        entry.target_chapter_id !== null
          ? await this.chaptersService.findActiveForWorkAndContentTypeInTx(
              entry.target_chapter_id,
              work.id,
              batch.content_type,
              tx,
            )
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
        (await this.chaptersService.countActiveByWorkAndTitleInTx(work.id, entry.title, tx)) > 0
      ) {
        throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
      }

      const files = UploadManifestFilesSchema.parse(entry.files);
      const expectedPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-`;
      const expectedSize = files.reduce((sum, file) => sum + file.size, 0);
      await this.resourcesService.validateAndActivateProductCandidateInTx(
        candidateId,
        expectedPrefix,
        expectedSize,
        tx,
      );

      const totalPage = batch.content_type === 'Manga' ? files.length : null;
      const chapter = target
        ? await this.chaptersService.replaceUploadedContentInTx(
            target.id,
            {
              title: target.title,
              productId: candidateId,
              uploaderId: ownerId,
              totalPage,
            },
            tx,
          )
        : await this.chaptersService.createUploadedInTx(
            {
              bizNo: uuidv7(),
              workId: work.id,
              contentType: batch.content_type,
              no: entry.no,
              priority: getReservedChapterPriority(entry),
              title: entry.title,
              productId: candidateId,
              uploaderId: ownerId,
              totalPage,
            },
            tx,
          );

      await this.resourcesService.disableInTx(
        [target?.product_id, target?.content_id],
        tx,
        new Date(),
      );

      await this.repository.markEntryCompleted(entry.id, chapter.id, tx);

      const remaining = await this.repository.countRemainingEntries(id, tx);
      if (remaining === 0) {
        await this.repository.markBatchStatus(id, 'Completed', undefined, tx);
      }

      return chapter.id;
    });
  }

  async cancelUploadBatch(
    workId: number,
    requestId: string,
    ownerId: number,
  ): Promise<AdminUploadBatchCancelOutput> {
    return this.repository.runTransaction(async (tx) => {
      await this.repository.lockWork(workId, tx);
      const batch = await this.repository.findByOwnerAndRequestId(ownerId, requestId, tx);
      if (batch && batch.work_id !== workId) {
        throw new AppDomainError('FORBIDDEN', '无权取消其他作品的上传批次');
      }
      if (batch?.status === 'Pending') {
        await this.repository.markBatchStatus(batch.id, 'Expired', new Date(), tx);
      }
      return { cancelled: true };
    });
  }

  /** 按批次顺序回收过期暂存目录，失败的批次保留给下一次调度重试。 */
  async cleanExpiredUploads(): Promise<number> {
    const batches = await this.repository.expireBatches();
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

  private async cleanExpiredBatch(batch: ExpiredUploadBatchRecord): Promise<boolean> {
    try {
      for (const chapter of batch.Chapters) {
        // 这里只处理临时目录；正式目录由 Resource 的生命周期管理。
        if (!chapter.prefix.startsWith('UploadStaging/')) continue;
        // oxlint-disable-next-line eslint/no-await-in-loop -- 定时清理按序删除暂存目录，失败时保留批次且避免并发触发 COS 限流
        await this.cos.deleteObjectByKey(chapter.prefix);
      }
      await this.repository.markBatchCleaned(batch.id);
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
    objects: ReadonlyArray<CosDirectoryObject>,
  ): Promise<void> {
    const sizes = new Map(objects.map((object) => [object.key, object.size]));
    if (
      objects.length !== files.length ||
      files.some((file) => sizes.get(`${prefix}${file.name}`) !== file.size)
    ) {
      throw new AppDomainError('UPLOAD_PRODUCT_INVALID', '文件缺失或大小不符，请重试上传');
    }

    if (contentType === 'Novel') {
      const indexFile = files.find((file) => file.name === 'index.json');
      if (!indexFile || indexFile.size > NOVEL_INDEX_MAX_BYTES) {
        throw new AppDomainError('UPLOAD_PRODUCT_INVALID', '小说索引过大或缺失');
      }

      let blocks;
      try {
        const rawText = await this.cos.readTextObject(`${prefix}index.json`);
        blocks = NovelIndexSchema.parse(JSON.parse(rawText));
      } catch {
        throw new AppDomainError('UPLOAD_PRODUCT_INVALID', '小说索引格式错误');
      }

      const imageNames = new Set(
        files
          .filter((file) => file.name !== 'index.json')
          .map((file) => file.name.replace(FILE_EXT_PATTERN, '')),
      );
      if (blocks.some((block) => block.type === 'img' && !imageNames.has(block.url))) {
        throw new AppDomainError('UPLOAD_PRODUCT_INVALID', '小说索引引用了不存在的插图');
      }
    }
  }
}
