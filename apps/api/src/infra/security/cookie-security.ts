import type { CookieSerializeOptions } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';

export const MUTATING_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const resolveCookieSecure = (req: NodeRequest, mode: 'auto' | 'true' | 'false'): boolean => {
  if (mode === 'true') {
    return true;
  }
  if (mode === 'false') {
    return false;
  }
  return req.secure || req.protocol === 'https';
};

export const buildHttpOnlyCookieOptions = (
  req: NodeRequest,
  config: AppConfigService,
  options: { path: string; maxAgeSeconds?: number },
): CookieSerializeOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  path: options.path,
  secure: resolveCookieSecure(req, config.auth.refreshCookieSecure),
  ...(options.maxAgeSeconds !== undefined ? { maxAge: options.maxAgeSeconds } : {}),
  ...(config.auth.refreshCookieDomain !== undefined
    ? { domain: config.auth.refreshCookieDomain }
    : {}),
});

export const extractCookieValue = (req: NodeRequest, cookieName: string): string | undefined => {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || header.length === 0) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    if (name !== cookieName) {
      continue;
    }
    const rawValue = part.slice(eqIndex + 1).trim();
    if (rawValue.length === 0) {
      return undefined;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return undefined;
};

export const assertTrustedOrigin = (
  req: NodeRequest,
  allowedOrigins: ReadonlyArray<string>,
  options: { requireOrigin: boolean },
): void => {
  const rawOrigin = req.headers.origin;
  const origin =
    typeof rawOrigin === 'string' && rawOrigin.trim().length > 0 ? rawOrigin.trim() : undefined;

  if (!origin) {
    const fetchSite = req.headers['sec-fetch-site'];
    if (options.requireOrigin || fetchSite === 'cross-site') {
      throw new AppError('FORBIDDEN', '请求来源不受信任');
    }
    return;
  }

  if (!allowedOrigins.includes(origin)) {
    throw new AppError('FORBIDDEN', '请求来源不受信任');
  }
};
