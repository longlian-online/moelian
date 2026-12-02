/** 空字符串与 undefined 均视为不筛，避免生成无意义的 LIKE '%%'。 */
export const containsFilter = (value: string | undefined): { contains: string } | undefined =>
  value !== undefined && value.length > 0 ? { contains: value } : undefined;

export const notFilter = <T>(value: T | undefined): { not: T } | undefined =>
  value !== undefined ? { not: value } : undefined;
