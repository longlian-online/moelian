/** 空字符串与 undefined 均视为不筛，避免生成无意义的 LIKE/ILIKE '%%'。 */
export const containsFilter = (
  value: string | undefined,
  mode?: 'default' | 'insensitive',
): { contains: string; mode?: 'default' | 'insensitive' } | undefined => {
  if (value === undefined || value.length === 0) return undefined;
  return mode !== undefined ? { contains: value, mode } : { contains: value };
};

export const notFilter = <T>(value: T | undefined): { not: T } | undefined =>
  value !== undefined ? { not: value } : undefined;
