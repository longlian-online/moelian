import { APP_ERRORS } from '@moelian/contracts/errors';

export const userErrorMessage = (error: unknown, fallback = '暂时无法连接，请稍后重试'): string => {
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
