import { DAY_MS } from '#shared/beijingDate';
import type { ContentType } from '~~/generated/prisma/client';
import { Prisma, Status } from '~~/generated/prisma/client';

// shortcut: 单实例进程内存缓存近 24h 全站热度排序（60 分钟 TTL）, 部署切多副本或作品超万部时改用持久化缓存。
const POPULAR_CACHE_TTL_MS = 60 * 60 * 1000;

interface RankedPopularWork {
  id: number;
  contentType: ContentType;
}

let popularCache: { items: Array<RankedPopularWork>; expireAt: number } | undefined;
let popularInFlight: Promise<Array<RankedPopularWork>> | undefined;

export const resetPopularWorksCache = () => {
  popularCache = undefined;
  popularInFlight = undefined;
};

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

interface PopularWorkIdsInput {
  type?: ContentType;
  excludeId?: number;
  limit: number;
  now?: Date;
}

/** 一次查出所有公开未删除作品的近 24 小时阅读热度排序，供各榜单入口在内存中按类型切片复用。 */
const queryRankedPopularWorks = async (now: Date) => {
  const windowStart = new Date(now.getTime() - DAY_MS);
  return useDB().$queryRaw<Array<RankedPopularWork>>(Prisma.sql`
    WITH candidates AS (
      SELECT w."id", w."content_type"
      FROM "Work" w
      WHERE w."status" = ${Status.Enable}::"Status"
        AND w."deleted_at" IS NULL
    )
    SELECT w."id", w."content_type" AS "contentType"
    FROM candidates w
    LEFT JOIN (
      SELECT e."work_id",
             COUNT(*) FILTER (WHERE e."event_type" = 'chapter_view') AS chapter_views,
             COUNT(*) FILTER (WHERE e."event_type" = 'chapter_complete') AS chapter_completions
      FROM "AnalyticsEvent" e
      JOIN candidates candidate ON candidate."id" = e."work_id"
      WHERE e."received_at" >= ${windowStart}
        AND e."received_at" < ${now}
        AND e."event_type" IN ('chapter_view', 'chapter_complete')
      GROUP BY e."work_id"
    ) stats ON stats."work_id" = w."id"
    LEFT JOIN (
      SELECT DISTINCT ON (c."work_id") c."work_id", c."created_at"
      FROM "Chapter" c
      JOIN candidates candidate ON candidate."id" = c."work_id"
      WHERE c."status" = 'Enable' AND c."deleted_at" IS NULL
      ORDER BY c."work_id", c."id" DESC
    ) latest ON latest."work_id" = w."id"
    ORDER BY COALESCE(stats.chapter_views, 0) DESC,
             COALESCE(stats.chapter_completions, 0) DESC,
             latest."created_at" DESC NULLS LAST,
             w."id" DESC
  `);
};

const getRankedPopularWorks = (now: Date): Promise<Array<RankedPopularWork>> => {
  const nowMs = now.getTime();
  if (popularCache && nowMs < popularCache.expireAt) {
    return Promise.resolve(popularCache.items);
  }
  popularInFlight ??= queryRankedPopularWorks(now)
    .then((items) => {
      popularCache = { items, expireAt: nowMs + POPULAR_CACHE_TTL_MS };
      return items;
    })
    .finally(() => {
      popularInFlight = undefined;
    });
  return popularInFlight;
};

/** 按近 24 小时章节打开量和读完量降序取公开作品 ID，不足时按最新章节更新补足。 */
const popularWorkIdsForWeb = async ({
  type,
  excludeId,
  limit,
  now = new Date(),
}: PopularWorkIdsInput) => {
  const ranked = await getRankedPopularWorks(now);
  const ids: Array<number> = [];
  for (const item of ranked) {
    if (type && item.contentType !== type) continue;
    if (excludeId !== undefined && item.id === excludeId) continue;
    ids.push(item.id);
    if (ids.length >= limit) break;
  }
  return ids;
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
