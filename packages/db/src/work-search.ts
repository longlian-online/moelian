import type { Prisma } from './generated/prisma/client.ts';

/** 排除内部检索派生列，避免列表、详情与推荐等非检索读取路径冗余传输。 */
export const WORK_SEARCH_OMIT = {
  search_title_compact: true,
  search_author_compact: true,
  search_group_compact: true,
} as const satisfies Prisma.WorkOmit;
