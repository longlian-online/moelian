import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';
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

/** 计算近 7 天（含当天）北京时间起始时间，与后台统计口径保持一致。 */
const recentSevenDayStart = (now: Date = new Date()): Date =>
  new Date(beijingDayStart(formatBeijingDate(now)).getTime() - 6 * DAY_MS);

/** 按近 7 天「详情访问量 + 章节访问量」降序取公开作品 ID，不足时按最新章节更新补足。 */
const popularWorkIdsForWeb = async ({
  type,
  excludeId,
  limit,
  now = new Date(),
}: PopularWorkIdsInput) => {
  const windowStart = recentSevenDayStart(now);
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
      SELECT e."work_id", COUNT(*)::bigint AS views
      FROM "AnalyticsEvent" e
      JOIN candidates candidate ON candidate."id" = e."work_id"
      WHERE e."received_at" >= ${windowStart}
        AND e."event_type" IN ('work_detail_view', 'chapter_view')
      GROUP BY e."work_id"
    ) stats ON stats."work_id" = w."id"
    LEFT JOIN (
      SELECT DISTINCT ON (c."work_id") c."work_id", c."created_at"
      FROM "Chapter" c
      JOIN candidates candidate ON candidate."id" = c."work_id"
      WHERE c."status" = 'Enable' AND c."deleted_at" IS NULL
      ORDER BY c."work_id", c."id" DESC
    ) latest ON latest."work_id" = w."id"
    ORDER BY COALESCE(stats.views, 0) DESC, latest."created_at" DESC NULLS LAST, w."id" DESC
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
