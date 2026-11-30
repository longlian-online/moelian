import { Inject, Injectable } from '@nestjs/common';

import type { Chapter, ContentType, DbClient, Prisma, SerialStatus } from '@moelian/db';
import { Prisma as PrismaNamespace, Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';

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

@Injectable()
export class ChaptersRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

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

  async findActiveById(id: number): Promise<Chapter | null> {
    return this.db.chapter.findFirst({
      where: { id, deleted_at: null },
    });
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

  /** 更新章节标题和排序，持 Work FOR UPDATE 锁与上传批次预留互斥。 */
  async updateWithWorkLock(data: {
    readonly id: number;
    readonly priority: number;
    readonly title: string;
  }): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const chapter = await tx.chapter.findFirst({
        where: { id: data.id, deleted_at: null },
        select: { work_id: true },
      });
      if (!chapter) {
        throw new AppDomainError('NOT_FOUND');
      }

      await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${chapter.work_id} FOR UPDATE`;

      const current = await tx.chapter.findFirst({
        where: { id: data.id, deleted_at: null },
        select: { title: true },
      });
      if (!current) {
        throw new AppDomainError('NOT_FOUND');
      }

      if (current.title !== data.title) {
        const duplicateCount = await tx.chapter.count({
          where: {
            work_id: chapter.work_id,
            title: data.title,
            deleted_at: null,
            id: { not: data.id },
          },
        });
        if (duplicateCount > 0) {
          throw new AppDomainError('CHAPTER_TITLE_CONFLICT');
        }

        const reserved = await tx.uploadBatchChapter.findFirst({
          where: {
            title: data.title,
            chapter_id: null,
            Batch: {
              work_id: chapter.work_id,
              status: 'Pending',
              expires_at: { gt: new Date() },
            },
          },
          select: { id: true },
        });
        if (reserved) {
          throw new AppDomainError('CHAPTER_UPLOADING');
        }
      }

      await tx.chapter.update({
        where: { id: data.id },
        data: { priority: data.priority, title: data.title },
      });
    });
  }

  async softDeleteWithResources(
    id: number,
    contentId: number | null,
    productId: number | null,
    now: Date,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.chapter.update({
        where: { id },
        data: { deleted_at: now },
      });
      if (contentId !== null) {
        await tx.resource.update({
          where: { id: contentId },
          data: { status: Status.Disable },
        });
      }
      if (productId !== null) {
        await tx.resource.update({
          where: { id: productId },
          data: { status: Status.Disable },
        });
      }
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
          OR: [
            { content_type: 'Manga', product_id: { not: null } },
            {
              content_type: 'Novel',
              OR: [{ product_id: { not: null } }, { content_id: { not: null } }],
            },
          ],
        },
        data: { status: Status.Enable },
      });
      const total = await tx.chapter.count({ where: baseWhere });
      return { published: result.count, skipped: total - result.count };
    });
  }
}
