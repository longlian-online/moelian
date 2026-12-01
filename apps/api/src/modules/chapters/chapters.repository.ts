import { Inject, Injectable } from '@nestjs/common';

import type {
  Chapter,
  ContentType,
  DbClient,
  DbTransactionClient,
  Prisma,
  SerialStatus,
} from '@moelian/db';
import { ContentType as DbContentType, Prisma as PrismaNamespace, Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface ListChaptersForAdminParams {
  readonly id?: number;
  readonly workId?: number;
  readonly status?: Status;
  readonly contentType?: ContentType;
  readonly title?: string;
  readonly page: number;
  readonly limit: number;
}

export type EnabledChapterWithWork = Chapter & {
  Work: {
    id: number;
    title: string;
    author: string;
    serial_status: SerialStatus;
  };
};

export interface PublishAllResult {
  readonly published: number;
  readonly skipped: number;
}

export interface CreateUploadedChapterInput {
  readonly bizNo: string;
  readonly workId: number;
  readonly contentType: ContentType;
  readonly no: number;
  readonly priority: number;
  readonly title: string;
  readonly productId: number;
  readonly uploaderId: number;
  readonly totalPage: number | null;
}

export interface ReplaceUploadedChapterInput {
  readonly title: string;
  readonly productId: number;
  readonly uploaderId: number;
  readonly totalPage: number | null;
}

/** 漫画要求 product_id 就绪；小说兼容新版 product_id 与旧版 content_id。 */
const CHAPTER_PRODUCT_READY_WHERE: Prisma.ChapterWhereInput = {
  OR: [
    { content_type: DbContentType.Manga, product_id: { not: null } },
    {
      content_type: DbContentType.Novel,
      OR: [{ product_id: { not: null } }, { content_id: { not: null } }],
    },
  ],
};

@Injectable()
export class ChaptersRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async runTransaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  async lockWork(workId: number, tx: DbTransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${workId} FOR UPDATE`;
  }

  async lockChapter(chapterId: number, tx: DbTransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Chapter" WHERE id = ${chapterId} FOR UPDATE`;
  }

  async listForAdmin(
    params: ListChaptersForAdminParams,
  ): Promise<{ readonly items: Array<Chapter>; readonly total: number }> {
    const where: Prisma.ChapterWhereInput = {
      deleted_at: null,
      ...(params.id !== undefined ? { id: params.id } : {}),
      ...(params.workId !== undefined ? { work_id: params.workId } : {}),
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.contentType !== undefined ? { content_type: params.contentType } : {}),
      ...(params.title !== undefined ? { title: { contains: params.title } } : {}),
    };
    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      this.db.chapter.count({ where }),
      this.db.chapter.findMany({
        where,
        skip,
        take: params.limit,
        orderBy: [{ priority: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return { items, total };
  }

  async findActiveById(id: number, tx?: DbTransactionClient): Promise<Chapter | null> {
    const client = tx ?? this.db;
    return client.chapter.findFirst({
      where: { id, deleted_at: null },
    });
  }

  async findActiveForWorkAndContentType(
    id: number,
    workId: number,
    contentType: ContentType,
    tx?: DbTransactionClient,
  ): Promise<Chapter | null> {
    const client = tx ?? this.db;
    return client.chapter.findFirst({
      where: {
        id,
        work_id: workId,
        content_type: contentType,
        deleted_at: null,
      },
    });
  }

  async findActiveByWorkAndTitles(
    workId: number,
    titles: ReadonlyArray<string>,
    tx?: DbTransactionClient,
  ): Promise<Array<Chapter>> {
    if (titles.length === 0) return [];
    const client = tx ?? this.db;
    return client.chapter.findMany({
      where: {
        work_id: workId,
        deleted_at: null,
        title: { in: [...titles] },
      },
    });
  }

  async findActiveByWorkAndIds(
    workId: number,
    ids: ReadonlyArray<number>,
    contentType: ContentType,
    tx?: DbTransactionClient,
  ): Promise<Array<Chapter>> {
    if (ids.length === 0) return [];
    const client = tx ?? this.db;
    return client.chapter.findMany({
      where: {
        id: { in: [...ids] },
        work_id: workId,
        content_type: contentType,
        deleted_at: null,
      },
    });
  }

  async countActiveByWorkAndTitle(
    workId: number,
    title: string,
    excludeId?: number,
    tx?: DbTransactionClient,
  ): Promise<number> {
    const client = tx ?? this.db;
    return client.chapter.count({
      where: {
        work_id: workId,
        title,
        deleted_at: null,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
    });
  }

  async hasPendingUploadReservationByTitle(
    workId: number,
    title: string,
    now: Date,
    tx?: DbTransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.db;
    const reserved = await client.uploadBatchChapter.findFirst({
      where: {
        title,
        chapter_id: null,
        Batch: {
          work_id: workId,
          status: 'Pending',
          expires_at: { gt: now },
        },
      },
      select: { id: true },
    });
    return reserved !== null;
  }

  async aggregateMaxNoAndPriority(
    workId: number,
    tx?: DbTransactionClient,
  ): Promise<{ readonly maxNo: number; readonly maxPriority: number }> {
    const client = tx ?? this.db;
    const aggregate = await client.chapter.aggregate({
      where: { work_id: workId, deleted_at: null },
      _max: { no: true, priority: true },
    });
    return {
      maxNo: aggregate._max.no ?? 0,
      maxPriority: aggregate._max.priority ?? 0,
    };
  }

  async findEnabledWithWorkById(id: number): Promise<EnabledChapterWithWork | null> {
    return this.db.chapter.findFirst({
      where: {
        id,
        status: Status.Enable,
        deleted_at: null,
        Work: { deleted_at: null },
      },
      include: {
        Work: {
          select: {
            id: true,
            title: true,
            author: true,
            serial_status: true,
          },
        },
      },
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
    return this.db.$queryRaw<Array<Chapter>>(PrismaNamespace.sql`
SELECT *
FROM (
  SELECT *, "row_number" () OVER (
    PARTITION BY work_id
    ORDER BY id DESC
  ) AS rn
  FROM "Chapter"
  WHERE "work_id" IN (${PrismaNamespace.join([...workIds])})
    AND "status" = 'Enable'
    AND "deleted_at" IS NULL
) ranked
WHERE rn = 1
`);
  }

  async countActiveByWorkId(workId: number): Promise<number> {
    return this.db.chapter.count({
      where: { work_id: workId, deleted_at: null },
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    await this.db.chapter.update({
      where: { id },
      data: { status },
    });
  }

  async updateTitleAndPriority(
    id: number,
    priority: number,
    title: string,
    tx?: DbTransactionClient,
  ): Promise<void> {
    const client = tx ?? this.db;
    await client.chapter.update({
      where: { id },
      data: { priority, title },
    });
  }

  async createUploaded(
    data: CreateUploadedChapterInput,
    tx?: DbTransactionClient,
  ): Promise<Chapter> {
    const client = tx ?? this.db;
    return client.chapter.create({
      data: {
        biz_no: data.bizNo,
        work_id: data.workId,
        content_type: data.contentType,
        no: data.no,
        priority: data.priority,
        title: data.title,
        product_id: data.productId,
        content_id: null,
        uploader_id: data.uploaderId,
        total_page: data.totalPage,
        status: Status.Disable,
      },
    });
  }

  async replaceUploadedContent(
    id: number,
    data: ReplaceUploadedChapterInput,
    tx?: DbTransactionClient,
  ): Promise<Chapter> {
    const client = tx ?? this.db;
    return client.chapter.update({
      where: { id },
      data: {
        title: data.title,
        product_id: data.productId,
        content_id: null,
        uploader_id: data.uploaderId,
        total_page: data.totalPage,
      },
    });
  }

  async softDelete(id: number, now: Date, tx?: DbTransactionClient): Promise<void> {
    const client = tx ?? this.db;
    await client.chapter.update({
      where: { id },
      data: { deleted_at: now },
    });
  }

  /** 持 Work FOR UPDATE 锁批量发布产物就绪章节，兼容旧版小说 content_id。 */
  async publishAllReady(workId: number): Promise<PublishAllResult | null> {
    return this.db.$transaction(async (tx) => {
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
      const result = await tx.chapter.updateMany({
        where: {
          ...baseWhere,
          status: Status.Disable,
          ...CHAPTER_PRODUCT_READY_WHERE,
        },
        data: { status: Status.Enable },
      });
      const total = await tx.chapter.count({ where: baseWhere });
      return { published: result.count, skipped: total - result.count };
    });
  }
}
