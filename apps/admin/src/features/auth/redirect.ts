import { z } from 'zod';

const REDIRECT_BASE_ORIGIN = 'http://localhost';

export const LOGIN_PATHNAME = '/login';
export const DEFAULT_AUTHENTICATED_PATH = '/';
const LOGIN_PATHNAME_PREFIX = `${LOGIN_PATHNAME}/`;

const hasControlChar = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const isLoginPathname = (pathname: string): boolean => {
  const lower = pathname.toLowerCase();
  return lower === LOGIN_PATHNAME || lower.startsWith(LOGIN_PATHNAME_PREFIX);
};

export const sanitizeRedirectPath = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string' || hasControlChar(raw)) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\')
  ) {
    return undefined;
  }

  try {
    const parsed = new URL(trimmed, REDIRECT_BASE_ORIGIN);
    // 复检点段归约（如 /.//evil.com -> //evil.com）后的规范路径，阻断协议相对跳转绕过。
    if (
      parsed.origin !== REDIRECT_BASE_ORIGIN ||
      !parsed.pathname.startsWith('/') ||
      parsed.pathname.startsWith('//') ||
      isLoginPathname(parsed.pathname)
    ) {
      return undefined;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return undefined;
  }
};

export const LoginSearchSchema = z.object({
  redirect: z
    .unknown()
    .optional()
    .transform((value) => sanitizeRedirectPath(value)),
});

export const buildLoginRedirect = (href: string): string | undefined => {
  const sanitized = sanitizeRedirectPath(href);
  return sanitized === undefined || sanitized === DEFAULT_AUTHENTICATED_PATH
    ? undefined
    : sanitized;
};
