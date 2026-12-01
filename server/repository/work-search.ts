import { workMetricsWindowEnd } from '#server/utils/workMetricTime';
import { DAY_MS } from '#shared/beijingDate';
import type { ContentType } from '~~/generated/prisma/client';
import { Prisma, Status } from '~~/generated/prisma/client';

const suggestionFields = {
  id: true,
  title: true,
  author: true,
  group: true,
  content_type: true,
  Cover: true,
} satisfies Prisma.WorkSelect;

const webWorkCardInclude = {
  Cover: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: { tag: { select: { content: true } } },
  },
} satisfies Prisma.WorkInclude;

export interface PopularWorksInput {
  type?: ContentType;
  excludeId?: number;
  limit?: number;
}

export interface PopularWorkIdsInput {
  type?: ContentType;
  excludeId?: number;
  limit: number;
  now?: Date;
}

/** 按最近 24 个整小时的章节访问量和读完量降序取公开作品 ID，不足时按最新章节更新补足。 */
const popularWorkIdsForWeb = async ({
  type,
  excludeId,
  limit,
  now = new Date(),
}: PopularWorkIdsInput) => {
  const windowEnd = workMetricsWindowEnd(now);
  const windowStart = new Date(windowEnd.getTime() - DAY_MS);
  const filters = [
    Prisma.sql`w."status" = ${Status.Enable}::"Status"`,
    Prisma.sql`w."deleted_at" IS NULL`,
  ];
  if (type) {
    filters.push(Prisma.sql`w."content_type" = ${type}::"ContentType"`);
  }
  if (excludeId !== undefined) {
    filters.push(Prisma.sql`w."id" <> ${excludeId}`);
  }
  const rows = await useDB().$queryRaw<Array<{ id: number }>>(Prisma.sql`
    WITH candidates AS (
      SELECT w."id"
      FROM "Work" w
      WHERE ${Prisma.join(filters, ' AND ')}
    )
    SELECT w."id"
    FROM candidates w
    LEFT JOIN (
      SELECT m."work_id", SUM(m."chapter_views") AS chapter_views,
             SUM(m."chapter_completions") AS chapter_completions
      FROM "WorkMetricBucket" m
      JOIN candidates candidate ON candidate."id" = m."work_id"
      WHERE m."period_type" = 'HOUR'
        AND m."period_start" >= ${windowStart.toISOString()}::timestamptz
        AND m."period_start" < ${windowEnd.toISOString()}::timestamptz
      GROUP BY m."work_id"
    ) stats ON stats."work_id" = w."id"
    LEFT JOIN (
      SELECT DISTINCT ON (c."work_id") c."work_id", c."created_at"
      FROM "Chapter" c
      JOIN candidates candidate ON candidate."id" = c."work_id"
      WHERE c."status" = 'Enable' AND c."deleted_at" IS NULL
      ORDER BY c."work_id", c."id" DESC
    ) latest ON latest."work_id" = w."id"
    ORDER BY COALESCE(stats.chapter_views, 0) DESC, COALESCE(stats.chapter_completions, 0) DESC,
             latest."created_at" DESC NULLS LAST, w."id" DESC
    LIMIT ${limit}
  `);
  return rows.map((item) => item.id);
};

export const suggestForWeb = async (key: string) =>
  useDB().work.findMany({
    where: {
      status: Status.Enable,
      deleted_at: null,
      OR: [
        { title: { contains: key, mode: 'insensitive' } },
        { author: { contains: key, mode: 'insensitive' } },
        { group: { contains: key, mode: 'insensitive' } },
      ],
    },
    select: suggestionFields,
    orderBy: { id: 'desc' },
    take: 8,
  });

export const searchRecommendationsForWeb = async () => {
  const ids = await popularWorkIdsForWeb({ limit: 5 });
  if (!ids.length) return [];
  const list = await useDB().work.findMany({
    where: {
      id: { in: ids },
      status: Status.Enable,
      deleted_at: null,
    },
    select: suggestionFields,
  });
  const order = new Map(ids.map((id, index) => [id, index]));
  return list.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
};

export const popularWorksForWeb = async (input: PopularWorksInput) => {
  const ids = await popularWorkIdsForWeb({
    type: input.type,
    excludeId: input.excludeId,
    limit: input.limit ?? 4,
  });
  if (!ids.length) return [];
  const list = await useDB().work.findMany({
    where: {
      id: { in: ids },
      status: Status.Enable,
      deleted_at: null,
    },
    include: webWorkCardInclude,
  });
  const order = new Map(ids.map((id, index) => [id, index]));
  return list.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
};
