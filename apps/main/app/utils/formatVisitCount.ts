export const formatVisitCount = (value = 0): string => {
  const count = Math.max(0, Math.floor(value));

  // 沿用 Umami 的缩写精度。门槛提前半个舍入单位，
  // 让进位时切到下一档，例如 9995 显示为 10.0k。
  if (count >= 999_950_000) return `${(count / 1_000_000_000).toFixed(1)}b`;
  if (count >= 999_500) return `${(count / 1_000_000).toFixed(1)}m`;
  if (count >= 99_950) return `${(count / 1_000).toFixed(0)}k`;
  if (count >= 9_995) return `${(count / 1_000).toFixed(1)}k`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(2)}k`;
  return String(count);
};
