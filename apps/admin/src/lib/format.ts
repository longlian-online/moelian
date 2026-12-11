const BYTE_UNITS: ReadonlyArray<string> = ['B', 'KB', 'MB', 'GB'];
const BYTE_UNIT_STEP = 1024;
const COMPACT_DECIMAL_THRESHOLD = 100;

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
