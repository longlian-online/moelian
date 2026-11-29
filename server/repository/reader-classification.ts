import { splitClassificationTags } from '#shared/readerClassification';
import type { ReaderClassificationScene } from '~~/generated/prisma/client';
import { ContentType, Prisma, Status } from '~~/generated/prisma/client';

export interface StoredClassificationSubmission {
  work_id: number;
  chapter_id: number;
  scene: ReaderClassificationScene;
  ending_tag_id: number | null;
  tagIds: Array<number>;
}

export interface CreateClassificationSubmissionInput {
  workId: number;
  chapterId: number;
  scene: ReaderClassificationScene;
  genreTagIds: Array<number>;
  endingTagId: number | null;
  requestId: string;
}

export interface WorkClassificationSummaryRaw {
  work: {
    id: number;
    title: string;
    serial_status: 'Serializing' | 'Completed';
    officialTags: Array<string>;
  };
  sceneCounts: Array<{ scene: ReaderClassificationScene; count: number }>;
  endingRows: Array<{ content: string; count: number }>;
  genreRows: Array<{
    tagId: number;
    content: string;
    deleted: boolean;
    scene: ReaderClassificationScene;
    count: number;
  }>;
}

export const findPublishedWorkForClassification = async (workId: number) =>
  useDB().work.findFirst({
    where: { id: workId, status: Status.Enable, deleted_at: null },
    select: { id: true, serial_status: true, content_type: true },
  });

export const listReadableChaptersForClassification = async (workId: number) =>
  useDB().chapter.findMany({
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

export const findActiveTagsByIds = async (ids: Array<number>) => {
  if (ids.length === 0) return [];
  return useDB().tag.findMany({
    where: { id: { in: ids }, deleted_at: null },
    select: { id: true, content: true },
  });
};

export const hasCompleteActiveEndingTags = async (): Promise<boolean> => {
  const tags = await useDB().tag.findMany({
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
};

export const findSubmissionByRequestId = async (
  requestId: string,
): Promise<StoredClassificationSubmission | null> => {
  const row = await useDB().readerClassificationSubmission.findUnique({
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
};

/** 原子写入提交记录与去重后的题材关联；若 request_id 已存在则交由上层按幂等或冲突处理。 */
export const createClassificationSubmission = async (
  input: CreateClassificationSubmissionInput,
) => {
  try {
    const created = await useDB().readerClassificationSubmission.create({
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
    return { created: true as const, scene: created.scene };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { created: false as const };
    }
    throw error;
  }
};

export const getWorkClassificationSummaryRaw = async (
  workId: number,
): Promise<WorkClassificationSummaryRaw | null> => {
  const db = useDB();
  const work = await db.work.findFirst({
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
    db.readerClassificationSubmission.groupBy({
      by: ['scene'],
      where: { work_id: workId },
      _count: { _all: true },
    }),
    db.readerClassificationSubmission.groupBy({
      by: ['ending_tag_id'],
      where: {
        work_id: workId,
        scene: 'CompletedLastChapter',
        ending_tag_id: { not: null },
      },
      _count: { _all: true },
    }),
    db.$queryRaw<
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
  const endingTags = endingTagIds.length
    ? await db.tag.findMany({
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
};
