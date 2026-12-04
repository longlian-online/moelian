import { Inject, Injectable } from '@nestjs/common';

import { CosService } from '#infra/cos/cos.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import type {
  AdminChapterListOutput,
  AdminChapterListQuery,
  AdminChapterUpdateBody,
  AdminWorkPublishAllOutput,
} from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { PublicChapterContent } from '@moelian/contracts/public';
import type { Chapter, DbClient, DbTransactionClient } from '@moelian/db';
import { containsFilter, ContentType, Prisma, Status, UploadBatchStatus } from '@moelian/db';

import {
  ChaptersMapper,
  ENABLED_CHAPTER_WORK_INCLUDE,
  isChapterProductReady,
} from './chapters.mapper.ts';

export type CreateUploadedChapterInput = Readonly<
  Pick<Chapter, 'biz_no' | 'work_id' | 'content_type' | 'no' | 'priority' | 'title' | 'total_page'>
> & {
  readonly product_id: number;
  readonly uploader_id: number;
};

export type ReplaceUploadedChapterInput = Readonly<Pick<Chapter, 'title' | 'total_page'>> & {
  readonly product_id: number;
  readonly uploader_id: number;
};

const CHAPTER_PRODUCT_READY_WHERE: Prisma.ChapterWhereInput = {
  OR: [
    { content_type: ContentType.Manga, product_id: { not: null } },
    {
      content_type: ContentType.Novel,
      OR: [{ product_id: { not: null } }, { content_id: { not: null } }],
    },
  ],
};

const lockWorkRow = async (tx: DbTransactionClient, workId: number): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${workId} FOR UPDATE`;
};

@Injectable()
export class ChaptersService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: ChaptersMapper,
    private readonly cos: CosService,
    private readonly resourcesService: ResourcesService,
    private readonly resourceUrlService: ResourceUrlService,
    private readonly analyticsQueryService: AnalyticsQueryService,
  ) {}

  async getPublicContent(id: number): Promise<PublicChapterContent> {
    const chapter = await this.db.chapter.findFirst({
      where: {
        id,
        status: Status.Enable,
        deleted_at: null,
        Work: { deleted_at: null },
      },
      include: ENABLED_CHAPTER_WORK_INCLUDE,
    });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }

    const indexChapters = await this.listVisibleForWorkIndex(chapter.work_id);

    if (chapter.content_type === ContentType.Manga) {
      const urls = await this.resolveMangaUrls(chapter.product_id);
      return this.mapper.toPublicMangaContent(chapter, indexChapters, urls);
    }

    const novel = await this.resolveNovelContent(chapter);
    return this.mapper.toPublicNovelContent(chapter, indexChapters, novel);
  }

  async listForAdmin(query: AdminChapterListQuery): Promise<AdminChapterListOutput> {
    const where: Prisma.ChapterWhereInput = {
      deleted_at: null,
      id: query.id,
      work_id: query.workId,
      status: query.status,
      content_type: query.contentType,
      title: containsFilter(query.title),
    };
    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      this.db.chapter.count({ where }),
      this.db.chapter.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ priority: 'desc' }, { id: 'desc' }],
      }),
    ]);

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
    await this.db.$transaction(async (tx) => {
      const chapter = await tx.chapter.findFirst({ where: { id, deleted_at: null } });
      if (!chapter) {
        throw new AppError('NOT_FOUND');
      }

      await lockWorkRow(tx, chapter.work_id);

      const current = await tx.chapter.findFirst({ where: { id, deleted_at: null } });
      if (!current) {
        throw new AppError('NOT_FOUND');
      }

      if (current.title !== input.title) {
        const duplicateCount = await tx.chapter.count({
          where: {
            work_id: chapter.work_id,
            title: input.title,
            deleted_at: null,
            id: { not: id },
          },
        });
        if (duplicateCount > 0) {
          throw new AppError('CHAPTER_TITLE_CONFLICT');
        }

        const reserved = await tx.uploadBatchChapter.findFirst({
          where: {
            title: input.title,
            chapter_id: null,
            Batch: {
              work_id: chapter.work_id,
              status: UploadBatchStatus.Pending,
              expires_at: { gt: new Date() },
            },
          },
          select: { id: true },
        });
        if (reserved !== null) {
          throw new AppError('CHAPTER_UPLOADING');
        }
      }

      await tx.chapter.update({
        where: { id },
        data: { priority: input.priority, title: input.title },
      });
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    const chapter = await this.db.chapter.findFirst({ where: { id, deleted_at: null } });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    if (status === Status.Enable && !isChapterProductReady(chapter)) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    await this.db.chapter.update({
      where: { id },
      data: { status },
    });
  }

  async delete(id: number): Promise<void> {
    const chapter = await this.db.chapter.findFirst({ where: { id, deleted_at: null } });
    if (!chapter) {
      throw new AppError('NOT_FOUND');
    }
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.chapter.update({
        where: { id },
        data: { deleted_at: now },
      });
      await this.resourcesService.disableInTx([chapter.content_id, chapter.product_id], tx);
    });
  }

  async listVisibleForWorkIndex(workId: number): Promise<Array<Chapter>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: Status.Enable,
        deleted_at: null,
      },
      orderBy: [{ priority: 'asc' }, { id: 'asc' }],
    });
  }

  async listReadableIdsForWork(workId: number): Promise<Array<{ id: number }>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: Status.Enable,
        deleted_at: null,
        ...CHAPTER_PRODUCT_READY_WHERE,
      },
      orderBy: [{ priority: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  }

  async findLatestVisibleByWorkId(workId: number): Promise<Chapter | null> {
    return this.db.chapter.findFirst({
      where: {
        work_id: workId,
        status: Status.Enable,
        deleted_at: null,
      },
      orderBy: { id: 'desc' },
    });
  }

  async listLatestVisibleByWorkIds(workIds: ReadonlyArray<number>): Promise<Array<Chapter>> {
    if (workIds.length === 0) return [];
    return this.db.$queryRaw<Array<Chapter>>(Prisma.sql`
SELECT *
FROM (
  SELECT *, "row_number" () OVER (
    PARTITION BY work_id
    ORDER BY id DESC
  ) AS rn
  FROM "Chapter"
  WHERE "work_id" IN (${Prisma.join([...workIds])})
    AND "status" = 'Enable'
    AND "deleted_at" IS NULL
) ranked
WHERE rn = 1
`);
  }

  async workHasChapter(workId: number): Promise<boolean> {
    const count = await this.db.chapter.count({
      where: { work_id: workId, deleted_at: null },
    });
    return count > 0;
  }

  async publishAllReady(workId: number): Promise<AdminWorkPublishAllOutput> {
    const result = await this.db.$transaction(async (tx) => {
      const works = await tx.$queryRaw<Array<{ id: number }>>`
        SELECT id FROM "Work"
        WHERE id = ${workId} AND deleted_at IS NULL
        FOR UPDATE
      `;
      if (works.length === 0) return null;

      const baseWhere: Prisma.ChapterWhereInput = {
        work_id: workId,
        deleted_at: null,
      };
      const updated = await tx.chapter.updateMany({
        where: {
          ...baseWhere,
          status: Status.Disable,
          ...CHAPTER_PRODUCT_READY_WHERE,
        },
        data: { status: Status.Enable },
      });
      const total = await tx.chapter.count({ where: baseWhere });
      return { published: updated.count, skipped: total - updated.count };
    });

    if (!result) {
      throw new AppError('NOT_FOUND');
    }
    return result;
  }

  async lockInTx(tx: DbTransactionClient, chapterId: number): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Chapter" WHERE id = ${chapterId} FOR UPDATE`;
  }

  async createUploadedInTx(
    input: CreateUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Chapter> {
    return tx.chapter.create({
      data: {
        ...input,
        content_id: null,
        status: Status.Disable,
      },
    });
  }

  async replaceUploadedContentInTx(
    id: number,
    input: ReplaceUploadedChapterInput,
    tx: DbTransactionClient,
  ): Promise<Chapter> {
    return tx.chapter.update({
      where: { id },
      data: {
        ...input,
        content_id: null,
      },
    });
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
