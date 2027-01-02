import { field, type } from '@prisma/orm-postgres/contract-builder';

import { staticDb } from './contract.ts';

const LIKE_SPECIAL_CHARS_RE = /[\\%_]/g;

/** 转义 PostgreSQL LIKE/ILIKE 模式中的通配符（%、_、\），用于精确匹配或安全包含检索。 */
export const escapeLikePattern = (value: string): string =>
  value.replace(LIKE_SPECIAL_CHARS_RE, String.raw`\$&`);

export const toContainsIlikePattern = (value: string): string => `%${escapeLikePattern(value)}%`;

/** 跨模型软删除过滤片段，适用于任何含 deleted_at 列的模型与关联查询。 */
export const notDeleted = staticDb.fragment(
  { deleted_at: field.column(type.DateTime()).optional() },
  (rows) => rows.where((row) => row.deleted_at.isNull()),
);
