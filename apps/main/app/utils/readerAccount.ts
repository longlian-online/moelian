import { APP_ERRORS } from '@moelian/contracts/errors';

const LOCAL_ORIGIN = 'https://moelian.invalid';

const hasControlCharacter = (value: string): boolean => {
  for (const character of value) {
    if (character.charCodeAt(0) < 0x20) return true;
  }
  return false;
};

export const readerReturnPath = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    hasControlCharacter(value)
  )
    return '/manga';
  const target = new URL(value, LOCAL_ORIGIN);
  const path = target.pathname;
  const lowerPath = path.toLowerCase();
  if (
    target.origin !== LOCAL_ORIGIN ||
    path.startsWith('//') ||
    lowerPath === '/account' ||
    lowerPath.startsWith('/account/')
  ) {
    return '/manga';
  }
  return `${target.pathname}${target.search}${target.hash}`;
};

export const readerErrorMessage = (
  error: unknown,
  fallback = '暂时无法连接，请稍后重试',
): string => {
  const code = extractOrpcErrorCode(error);
  if (code === 'TOO_MANY_REQUESTS') return '操作过于频繁，请稍后再试';
  if (code && Object.hasOwn(APP_ERRORS, code)) {
    const spec: unknown = Reflect.get(APP_ERRORS, code);
    if (
      typeof spec === 'object' &&
      spec !== null &&
      'message' in spec &&
      typeof spec.message === 'string'
    )
      return spec.message;
  }
  return fallback;
};
