import { Inject, Injectable } from '@nestjs/common';

import { splitClassificationTags } from '@moelian/contracts/common';
import { ContentType, Prisma as PrismaNamespace, Status } from '@moelian/db';
import type { DbClient, ReaderClassificationScene, SerialStatus } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface StoredClassificationSubmission {
  readonly work_id: number;
  readonly chapter_id: number;
  readonly scene: ReaderClassificationScene;
  readonly ending_tag_id: number | null;
  readonly tagIds: Array<number>;
}

export interface CreateClassificationSubmissionInput {
  readonly workId: number;
  readonly chapterId: number;
  readonly scene: ReaderClassificationScene;
  readonly genreTagIds: ReadonlyArray<number>;
  readonly endingTagId: number | null;
  readonly requestId: string;
}

export interface WorkClassificationSummaryRaw {
  readonly work: {
    readonly id: number;
    readonly title: string;
    readonly serial_status: SerialStatus;
    readonly officialTags: Array<string>;
  };
  readonly sceneCounts: Array<{
    readonly scene: ReaderClassificationScene;
    readonly count: number;
  }>;
  readonly endingRows: Array<{ readonly content: string; readonly count: number }>;
  readonly genreRows: Array<{
    readonly tagId: number;
    readonly content: string;
    readonly deleted: boolean;
    readonly scene: ReaderClassificationScene;
    readonly count: number;
  }>;
}

@Injectable()
export class ReaderClassificationRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async findPublishedWorkForClassification(workId: number) {
    return this.db.work.findFirst({
      where: { id: workId, status: Status.Enable, deleted_at: null },
      select: { id: true, serial_status: true, content_type: true },
    });
  }

  async listReadableChaptersForClassification(workId: number): Promise<Array<{ id: number }>> {
    return this.db.chapter.findMany({
      where: {
        work_id: workId,
        status: Status.Enable,
        deleted_at: null,
        OR: [
          { content_type: ContentType.Manga, product_id: { not: null } },
          {
            content_type: ContentType.Novel,
            OR: [{ product_id: { not: null } }, { content_id: { not: null } }],
          },
        ],
      },
      orderBy: [{ priority: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  }

  async hasCompleteActiveEndingTags(): Promise<boolean> {
    const tags = await this.db.tag.findMany({
      where: {
        deleted_at: null,
        OR: [
          { content: { equals: 'HE', mode: 'insensitive' } },
          { content: { equals: 'BE', mode: 'insensitive' } },
        ],
      },
      select: { content: true },
    });
    return splitClassificationTags(tags).hasCompleteEndings;
  }

  async findSubmissionByRequestId(
    requestId: string,
  ): Promise<StoredClassificationSubmission | null> {
    const row = await this.db.readerClassificationSubmission.findUnique({
      where: { request_id: requestId },
      select: {
        work_id: true,
        chapter_id: true,
        scene: true,
        ending_tag_id: true,
        Tags: { select: { tag_id: true } },
      },
    });
    if (!row) return null;
    return {
      work_id: row.work_id,
      chapter_id: row.chapter_id,
      scene: row.scene,
      ending_tag_id: row.ending_tag_id,
      tagIds: row.Tags.map((item) => item.tag_id),
    };
  }

  /** 原子写入提交记录与去重后的题材关联；若 request_id 已存在则交由上层按幂等或冲突处理。 */
  async createClassificationSubmission(
    input: CreateClassificationSubmissionInput,
  ): Promise<
    | { readonly created: true; readonly scene: ReaderClassificationScene }
    | { readonly created: false }
  > {
    try {
      const created = await this.db.readerClassificationSubmission.create({
        data: {
          work_id: input.workId,
          chapter_id: input.chapterId,
          scene: input.scene,
          ending_tag_id: input.endingTagId,
          request_id: input.requestId,
          Tags: {
            create: input.genreTagIds.map((tagId) => ({ tag_id: tagId })),
          },
        },
        select: { scene: true },
      });
      return { created: true, scene: created.scene };
    } catch (error: unknown) {
      if (
        error instanceof PrismaNamespace.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { created: false };
      }
      throw error;
    }
  }

  async getWorkClassificationSummaryRaw(
    workId: number,
  ): Promise<WorkClassificationSummaryRaw | null> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: {
        id: true,
        title: true,
        serial_status: true,
        workTags: {
          where: { tag: { deleted_at: null } },
          select: { tag: { select: { content: true } } },
        },
      },
    });
    if (!work) return null;

    const [sceneGroups, endingGroups, genreGroups] = await Promise.all([
      this.db.readerClassificationSubmission.groupBy({
        by: ['scene'],
        where: { work_id: workId },
        _count: { _all: true },
      }),
      this.db.readerClassificationSubmission.groupBy({
        by: ['ending_tag_id'],
        where: {
          work_id: workId,
          scene: 'CompletedLastChapter',
          ending_tag_id: { not: null },
        },
        _count: { _all: true },
      }),
      this.db.$queryRaw<
        Array<{
          tag_id: number;
          content: string;
          deleted_at: Date | null;
          scene: ReaderClassificationScene;
          count: number;
        }>
      >`
        SELECT
          t."id" AS tag_id,
          t."content" AS content,
          t."deleted_at" AS deleted_at,
          s."scene" AS scene,
          COUNT(*)::int AS count
        FROM "ReaderClassificationSubmissionTag" st
        JOIN "ReaderClassificationSubmission" s ON s."id" = st."submission_id"
        JOIN "Tag" t ON t."id" = st."tag_id"
        WHERE s."work_id" = ${workId}
        GROUP BY t."id", t."content", t."deleted_at", s."scene"
      `,
    ]);

    const endingTagIds = endingGroups
      .map((group) => group.ending_tag_id)
      .filter((id): id is number => id !== null);
    const endingTags =
      endingTagIds.length > 0
        ? await this.db.tag.findMany({
            where: { id: { in: endingTagIds } },
            select: { id: true, content: true },
          })
        : [];
    const endingTagMap = new Map(endingTags.map((tag) => [tag.id, tag.content]));

    return {
      work: {
        id: work.id,
        title: work.title,
        serial_status: work.serial_status,
        officialTags: work.workTags.map((item) => item.tag.content),
      },
      sceneCounts: sceneGroups.map((group) => ({
        scene: group.scene,
        count: group._count._all,
      })),
      endingRows: endingGroups.flatMap((group) => {
        if (group.ending_tag_id === null) return [];
        const content = endingTagMap.get(group.ending_tag_id);
        return content ? [{ content, count: group._count._all }] : [];
      }),
      genreRows: genreGroups.map((row) => ({
        tagId: row.tag_id,
        content: row.content,
        deleted: row.deleted_at !== null,
        scene: row.scene,
        count: row.count,
      })),
    };
  }
}
