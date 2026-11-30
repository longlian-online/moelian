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
import { UploadsRepository } from './uploads.repository.ts';
import type { ExpiredUploadBatchRecord, UploadBatchRecord } from './uploads.repository.ts';

const FILE_EXT_PATTERN = /\.[^.]+$/;
const CANDIDATE_LEASE_REFRESH_INTERVAL_MS = 60_000;
const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;

@Injectable()
export class UploadsService {
  constructor(
    private readonly repository: UploadsRepository,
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

  async createUploadBatch(
    data: AdminUploadBatchCreateBody,
    ownerId: number,
  ): Promise<AdminUploadBatchCreateOutput> {
    return this.repository.createBatch(data, ownerId);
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
      const touched = await this.repository.touchBatch(id, ownerId);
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

    const chapters = entries.map((entry) => {
      const files = UploadManifestFilesSchema.parse(entry.files).map((file) => {
        const uploaded =
          entry.chapter_id !== null || sizes.get(`${entry.prefix}${file.name}`) === file.size;
        return {
          name: file.name,
          size: file.size,
          uploaded,
          url:
            !uploaded && batch.status === 'Pending'
              ? this.cos.getPresignedUploadUrl(`${entry.prefix}${file.name}`)
              : null,
        };
      });

      return {
        clientId: entry.client_id,
        title: entry.title,
        chapterId: entry.chapter_id,
        files,
      };
    });

    return {
      id: batch.id,
      status: batch.status,
      chapters,
    };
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
    const touched = await this.repository.touchBatch(id, ownerId);
    if (!touched) {
      throw new AppDomainError('UPLOAD_BATCH_EXPIRED');
    }

    const files = UploadManifestFilesSchema.parse(entry.files);
    const stagingObjects = await this.cos.listDirectoryObjects(entry.prefix);
    await this.validateProduct(entry.prefix, files, batch.content_type, stagingObjects);

    const finalPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-${uuidv7()}/`;
    // 先登记待清理候选产物，进程中断或并发确认落败时仍能由清理任务回收部分复制的文件。
    const candidateId = await this.repository.createProductCandidate(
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
          await this.repository.touchProductCandidate(candidateId);
          refreshedAt = Date.now();
        }
      },
    );

    await this.validateProduct(finalPrefix, files, batch.content_type, copiedObjects);
    const chapterId = await this.repository.completeChapter(id, clientId, ownerId, candidateId);
    return { chapterId };
  }

  async cancelUploadBatch(
    workId: number,
    requestId: string,
    ownerId: number,
  ): Promise<AdminUploadBatchCancelOutput> {
    return this.repository.cancelBatch(workId, requestId, ownerId);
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
