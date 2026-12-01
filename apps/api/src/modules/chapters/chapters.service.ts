import { Injectable } from '@nestjs/common';

import type {
  AdminChapterListOutput,
  AdminChapterListQuery,
  AdminChapterUpdateBody,
} from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { PublicChapterContent } from '@moelian/contracts/public';
import type { Chapter, ContentType as DbContentType, DbTransactionClient } from '@moelian/db';
import { ContentType, Status } from '@moelian/db';

import { CosService } from '../../infra/cos/cos.service.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { AnalyticsQueryService } from '../analytics/analytics-query.service.ts';
import { ResourceUrlService } from '../resources/resource-url.service.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import { ChaptersMapper, isChapterProductReady } from './chapters.mapper.ts';
import { ChaptersRepository } from './chapters.repository.ts';
import type {
  CreateUploadedChapterInput,
  PublishAllResult,
  ReplaceUploadedChapterInput,
} from './chapters.repository.ts';

@Injectable()
export class ChaptersService {
  constructor(
    private readonly repository: ChaptersRepository,
    private readonly mapper: ChaptersMapper,
    private readonly cos: CosService,
    private readonly resourcesService: ResourcesService,
    private readonly resourceUrlService: ResourceUrlService,
    private readonly analyticsQueryService: AnalyticsQueryService,
  ) {}

  async getPublicContent(id: number): Promise<PublicChapterContent> {
    const chapter = await this.repository.findEnabledWithWorkById(id);
    if (!chapter) {
      throw new AppDomainError('NOT_FOUND');
    }

    const indexChapters = await this.repository.listVisibleForWorkIndex(chapter.work_id);

    if (chapter.content_type === ContentType.Manga) {
      const urls = await this.resolveMangaUrls(chapter.product_id);
      return this.mapper.toPublicMangaContent(chapter, indexChapters, urls);
    }

    const novel = await this.resolveNovelContent(chapter);
    return this.mapper.toPublicNovelContent(chapter, indexChapters, novel);
  }

  async listForAdmin(query: AdminChapterListQuery): Promise<AdminChapterListOutput> {
    const { items, total } = await this.repository.listForAdmin({
      id: query.id,
      workId: query.workId,
      status: query.status,
      contentType: query.contentType,
      title: query.title,
      page: query.page,
      limit: query.limit,
    });
    const visits = await this.analyticsQueryService.chapterVisitCounts(
      items.map((item) => item.id),
    );
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item, visits.get(item.id) ?? 0)),
      total,
    };
  }

  /** 更新章节标题和排序，持 Work FOR UPDATE 锁与上传批次预留互斥。 */
  async update(id: number, input: AdminChapterUpdateBody): Promise<void> {
    await this.repository.runTransaction(async (tx) => {
      const chapter = await this.repository.findActiveById(id, tx);
      if (!chapter) {
        throw new AppDomainError('NOT_FOUND');
      }

      await this.repository.lockWork(chapter.work_id, tx);

      const current = await this.repository.findActiveById(id, tx);
      if (!current) {
        throw new AppDomainError('NOT_FOUND');
      }

      if (current.title !== input.title) {
        const duplicateCount = await this.repository.countActiveByWorkAndTitle(
          chapter.work_id,
          input.title,
          id,
          tx,
        );
        if (duplicateCount > 0) {
          throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
        }

        const reserved = await this.repository.hasPendingUploadReservationByTitle(
          chapter.work_id,
          input.title,
          new Date(),
          tx,
        );
        if (reserved) {
          throw new AppDomainError('CHAPTER_UPLOADING');
        }
      }

      await this.repository.updateTitleAndPriority(id, input.priority, input.title, tx);
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    const chapter = await this.repository.findActiveById(id);
    if (!chapter) {
      throw new AppDomainError('NOT_FOUND');
    }
    if (status === Status.Enable && !isChapterProductReady(chapter)) {
      throw new AppDomainError('RESOURCE_NOT_READY');
    }
    await this.repository.updateStatus(id, status);
  }

  async delete(id: number): Promise<void> {
    const chapter = await this.repository.findActiveById(id);
    if (!chapter) {
      throw new AppDomainError('NOT_FOUND');
    }
    const now = new Date();
    await this.repository.runTransaction(async (tx) => {
      await this.repository.softDelete(id, now, tx);
      await this.resourcesService.disableInTx([chapter.content_id, chapter.product_id], tx);
    });
  }

  async listVisibleForWorkIndex(workId: number): Promise<Array<Chapter>> {
    return this.repository.listVisibleForWorkIndex(workId);
  }

  async listReadableIdsForWork(workId: number): Promise<Array<{ id: number }>> {
    return this.repository.listReadableIdsForWork(workId);
  }

  async findLatestVisibleByWorkId(workId: number): Promise<Chapter | null> {
    return this.repository.findLatestVisibleByWorkId(workId);
  }

  async listLatestVisibleByWorkIds(workIds: ReadonlyArray<number>): Promise<Array<Chapter>> {
    return this.repository.listLatestVisibleByWorkIds(workIds);
  }

  async workHasChapter(workId: number): Promise<boolean> {
    return (await this.repository.countActiveByWorkId(workId)) > 0;
  }

  async publishAllReady(workId: number): Promise<PublishAllResult> {
    const result = await this.repository.publishAllReady(workId);
    if (!result) {
      throw new AppDomainError('NOT_FOUND');
    }
    return result;
  }

  async lockChapterInTx(chapterId: number, tx: DbTransactionClient): Promise<void> {
    await this.repository.lockChapter(chapterId, tx);
  }

  async findActiveByWorkAndTitlesInTx(
    workId: number,
    titles: ReadonlyArray<string>,
    tx: DbTransactionClient,
  ): Promise<Array<Chapter>> {
    return this.repository.findActiveByWorkAndTitles(workId, titles, tx);
  }

  async findActiveByWorkAndIdsInTx(
    workId: number,
    ids: ReadonlyArray<number>,
    contentType: DbContentType,
    tx: DbTransactionClient,
  ): Promise<Array<Chapter>> {
    return this.repository.findActiveByWorkAndIds(workId, ids, contentType, tx);
  }

  async findActiveForWorkAndContentTypeInTx(
    id: number,
    workId: number,
    contentType: DbContentType,
    tx: DbTransactionClient,
  ): Promise<Chapter | null> {
    return this.repository.findActiveForWorkAndContentType(id, workId, contentType, tx);
  }

  async countActiveByWorkAndTitleInTx(
    workId: number,
    title: string,
    tx: DbTransactionClient,
  ): Promise<number> {
    return this.repository.countActiveByWorkAndTitle(workId, title, undefined, tx);
  }

  async aggregateMaxNoAndPriorityInTx(
    workId: number,
    tx: DbTransactionClient,
  ): Promise<{ readonly maxNo: number; readonly maxPriority: number }> {
    return this.repository.aggregateMaxNoAndPriority(workId, tx);
  }

  async createUploadedInTx(
    input: CreateUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Chapter> {
    return this.repository.createUploaded(input, tx);
  }

  async replaceUploadedContentInTx(
    id: number,
    input: ReplaceUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Chapter> {
    return this.repository.replaceUploadedContent(id, input, tx);
  }

  private async resolveDirKey(
    resourceId: number | null,
    resourceType: typeof ResourceType.ExtractManga | typeof ResourceType.ExtractNovel,
  ): Promise<string> {
    if (resourceId !== null) {
      const resource = await this.resourcesService.findById(resourceId, Status.Enable);
      if (resource) {
        return resource.key;
      }
    }
    return this.resourceUrlService.defaultKey(resourceType);
  }

  private async resolveMangaUrls(productId: number | null): Promise<Array<string>> {
    const key = await this.resolveDirKey(productId, ResourceType.ExtractManga);
    return this.cos.getDirAllObjectUrls(key);
  }

  /**
   * 兼容小说新旧双存储格式：
   * 1. 新版（product_id）：COS ExtractNovel/ 目录（index.json + 插图）→ 返回 urlMap
   * 2. 旧版（content_id）：单个 DOCX 文件 → 返回 url
   */
  private async resolveNovelContent(
    chapter: Pick<Chapter, 'product_id' | 'content_id'>,
  ): Promise<{ readonly url?: string; readonly urlMap?: Record<string, string> }> {
    if (chapter.product_id !== null) {
      const key = await this.resolveDirKey(chapter.product_id, ResourceType.ExtractNovel);
      const entries = await this.cos.getDirAllObjectUrlMap(key);
      const urlMap: Record<string, string> = {};
      for (const entry of entries) {
        urlMap[entry.key] = entry.url;
      }
      return { urlMap };
    }

    if (chapter.content_id !== null) {
      const resource = await this.resourcesService.findById(chapter.content_id);
      return {
        url: this.resourceUrlService.resolveUrl(resource, ResourceType.Novel),
      };
    }

    return {};
  }
}
