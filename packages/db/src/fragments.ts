import type { Shape } from '@prisma/orm-postgres/components/runtime';

import type { DbClient } from './client.ts';
import type { Models } from './contract.ts';
import { staticDb } from './contract.ts';

const LIKE_SPECIAL_CHARS_RE = /[\\%_]/g;

/** 转义 PostgreSQL LIKE/ILIKE 模式中的通配符（%、_、\），用于精确匹配或安全包含检索。 */
export const escapeLikePattern = (value: string): string =>
  value.replace(LIKE_SPECIAL_CHARS_RE, String.raw`\$&`);

export const toContainsIlikePattern = (value: string): string => `%${escapeLikePattern(value)}%`;

/** 跨模型软删除过滤片段，适用于任何含 deleted_at 列的模型与关联查询。 */
export const notDeleted = staticDb.fragment(
  { deleted_at: { codecId: 'pg/timestamptz-date@1', nullable: true } },
  (rows) => rows.where((row) => row.deleted_at.isNull()),
);

/** 排除内部检索派生列（search_*_compact）的 Work 公开标量字段列表。 */
export const WORK_PUBLIC_FIELDS = [
  'id',
  'title',
  'content_type',
  'author',
  'group',
  'description',
  'serial_status',
  'length_type',
  'status',
  'published_at',
  'last_chapter_published_at',
  'cover_id',
  'creator_id',
  'created_at',
  'updated_at',
  'deleted_at',
] as const;

export type WorkPublic = Shape<
  Models.public_Work,
  { '-': 'search_title_compact' | 'search_author_compact' | 'search_group_compact' }
>;

type CountSelector = ReturnType<
  Parameters<DbClient['orm']['public']['Work']['aggregate']>[0] extends (agg: infer Agg) => unknown
    ? Agg extends { count: () => infer Result }
      ? () => Result
      : never
    : never
>;

export interface CountableCollection {
  aggregate(
    fn: (agg: { count(): CountSelector }) => { count: CountSelector },
  ): Promise<{ count: number }>;
}

/** 统计当前集合匹配行数（Prisma 8 顶层计数须经 aggregate，collection.count() 仅用于 include 归约）。 */
export const countRows = async (collection: CountableCollection): Promise<number> => {
  const { count } = await collection.aggregate((agg) => ({ count: agg.count() }));
  return count;
};
