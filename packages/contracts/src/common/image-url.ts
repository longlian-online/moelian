export const IMAGE_DELIVERY_STYLE_SEPARATOR = '!';

const IMAGE_STYLE_SUFFIX_PATTERN = new RegExp(`${IMAGE_DELIVERY_STYLE_SEPARATOR}[\\w-]+$`);

const VOLATILE_IMAGE_SIGN_PARAMS: ReadonlySet<string> = new Set([
  'token',
  't',
  'sig',
  'sign',
  'signature',
  'expires',
  'q-sign-algorithm',
  'q-ak',
  'q-sign-time',
  'q-key-time',
  'q-header-list',
  'q-url-param-list',
  'q-signature',
  'x-cos-security-token',
]);

const safeDecodeQueryKey = (rawKey: string): string => {
  try {
    return decodeURIComponent(rawKey.replaceAll('+', ' '));
  } catch {
    return rawKey;
  }
};

/** 剥离对象路径或文件名末尾的 CI `!style` 样式后缀（仅匹配末段，不误伤文件名内 `!`）。 */
export const stripImageStyleSuffix = (segment: string): string =>
  segment.replace(IMAGE_STYLE_SUFFIX_PATTERN, '');

/** 剥离临时鉴权查询参数（保留路径、`!style` 与稳定参数），生成防窗口轮换闪屏的稳定渲染键。 */
export const normalizeImageResourceKey = (src: string): string => {
  if (!src || src.startsWith('data:') || src.startsWith('blob:')) {
    return src;
  }
  const hashIndex = src.indexOf('#');
  const withoutHash = hashIndex >= 0 ? src.slice(0, hashIndex) : src;
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex < 0) {
    return withoutHash;
  }

  const basePart = withoutHash.slice(0, queryIndex);
  const rawQuery = withoutHash.slice(queryIndex + 1);
  if (rawQuery.length === 0) {
    return basePart;
  }

  const stableEntries: Array<{ key: string; value: string; raw: string }> = [];
  for (const segment of rawQuery.split('&')) {
    if (segment.length === 0) continue;
    const eqIndex = segment.indexOf('=');
    const rawKey = eqIndex >= 0 ? segment.slice(0, eqIndex) : segment;
    const rawValue = eqIndex >= 0 ? segment.slice(eqIndex + 1) : '';
    const decodedKey = safeDecodeQueryKey(rawKey);
    if (VOLATILE_IMAGE_SIGN_PARAMS.has(decodedKey.toLowerCase())) {
      continue;
    }
    stableEntries.push({ key: decodedKey, value: rawValue, raw: segment });
  }

  if (stableEntries.length === 0) {
    return basePart;
  }
  stableEntries.sort((left, right) =>
    left.key === right.key
      ? left.value.localeCompare(right.value)
      : left.key.localeCompare(right.key),
  );
  return `${basePart}?${stableEntries.map((entry) => entry.raw).join('&')}`;
};
