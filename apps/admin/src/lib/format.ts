const BYTE_UNITS: ReadonlyArray<string> = ['B', 'KB', 'MB', 'GB'];
const BYTE_UNIT_STEP = 1024;
const COMPACT_DECIMAL_THRESHOLD = 100;

const WAN_UNIT = 10_000;
const YI_UNIT = 100_000_000;
const WAN_INTEGER_THRESHOLD = 1_000_000;
const YI_INTEGER_THRESHOLD = 10_000_000_000;
const YI_CARRY_THRESHOLD = YI_UNIT - WAN_UNIT / 2;

const formatCompactChineseUnit = (scaled: number, unit: string, omitDecimals: boolean): string => {
  if (omitDecimals) {
    return `${Math.round(scaled)}${unit}`;
  }
  const rounded = Math.round(scaled * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}${unit}`;
};

export const formatChartAxisCount = (value: number): string => {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const normalized = Math.max(0, Math.round(value));
  if (normalized < WAN_UNIT) {
    return normalized.toLocaleString('zh-CN');
  }
  if (normalized >= YI_CARRY_THRESHOLD) {
    return formatCompactChineseUnit(normalized / YI_UNIT, '亿', normalized >= YI_INTEGER_THRESHOLD);
  }
  return formatCompactChineseUnit(normalized / WAN_UNIT, '万', normalized >= WAN_INTEGER_THRESHOLD);
};

export const formatByteSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  let index = 0;
  let value = bytes;
  while (value >= BYTE_UNIT_STEP && index < BYTE_UNITS.length - 1) {
    value /= BYTE_UNIT_STEP;
    index += 1;
  }
  const precision = index === 0 ? 0 : value >= COMPACT_DECIMAL_THRESHOLD ? 0 : 1;
  return `${value.toFixed(precision)} ${BYTE_UNITS[index] ?? 'B'}`;
};
