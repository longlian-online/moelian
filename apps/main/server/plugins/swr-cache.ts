import { isOgImagePath } from '#shared/seo/og-card';

const OK_STATUS = 200;
const ERROR_STATUS_THRESHOLD = 400;
const NOT_MODIFIED_STATUS = 304;
const NO_STORE_CACHE_CONTROL = 'no-store';
const NON_SHARED_CACHE_DIRECTIVE_RE = /(?:^|[\s,])(?:no-store|no-cache|private)(?:$|[\s,=])/i;
const MAX_AGE_DIRECTIVE_RE = /(?:^|[\s,])max-age=/i;
const S_MAXAGE_DIRECTIVE_RE = /(?:^|[\s,])s-maxage=/i;
const PUBLIC_DIRECTIVE_RE = /(?:^|[\s,])public(?:$|[\s,])/i;
const MULTI_SLASH_RE = /\/{2,}/g;
const TRAILING_SLASHES_RE = /\/+$/;

interface SwrCacheRuleLike {
  swr?: boolean;
  maxAge?: number;
  staleMaxAge?: number;
}

interface MutableRequestLike {
  url?: string;
  originalUrl?: string;
}

interface MutableResponseLike {
  statusCode?: number;
  headersSent?: boolean;
  getHeader?: (name: string) => unknown;
  setHeader?: (name: string, value: string) => unknown;
  end?: (...args: Array<never>) => unknown;
}

interface CacheableEventLike {
  method?: string;
  path?: string;
  _path?: string;
  context?: {
    _nitro?: {
      routeRules?: unknown;
    };
    nuxt?: {
      '~rendering-error'?: boolean;
    };
  };
  node?: {
    req?: MutableRequestLike;
    res?: MutableResponseLike;
  };
}

interface RenderResponseLike {
  statusCode?: number;
  headers?: Record<string, unknown>;
}

const normalizeUrlField = <T extends object>(target: T, key: keyof T): boolean => {
  const current = target[key];
  if (typeof current !== 'string') return false;
  const normalized = normalizeCachedUrl(current);
  if (normalized === current) return false;
  Reflect.set(target, key, normalized);
  return true;
};

export const normalizeCachedUrl = (raw: string): string => {
  const queryIndex = raw.indexOf('?');
  const pathname = queryIndex < 0 ? raw : raw.slice(0, queryIndex);
  const collapsed = pathname.replace(MULTI_SLASH_RE, '/');
  const withoutTrailingSlashes = collapsed.replace(TRAILING_SLASHES_RE, '');
  return withoutTrailingSlashes.length > 0 ? withoutTrailingSlashes.toLowerCase() : '/';
};

export const normalizeCachedRequestEvent = (
  event: CacheableEventLike,
  hasCacheRule: boolean,
): boolean => {
  if (!hasCacheRule) return false;
  if (event.method !== 'GET' && event.method !== 'HEAD') return false;
  const candidatePath = event._path ?? event.node?.req?.url ?? '';
  // /_og/** 路径含大小写敏感组件名与编码参数，显式豁免路径小写化以防破坏 OG 渲染。
  if (isOgImagePath(candidatePath)) return false;

  let changed = normalizeUrlField(event, '_path');
  const req = event.node?.req;
  if (req) {
    changed = normalizeUrlField(req, 'url') || changed;
    changed = normalizeUrlField(req, 'originalUrl') || changed;
  }

  return changed;
};

export const isNuxtErrorRenderEvent = (event: CacheableEventLike | undefined): boolean => {
  if (!event) return false;
  if (event.context?.nuxt?.['~rendering-error'] === true) return true;
  return typeof event._path === 'string' && event._path.startsWith('/__nuxt_error');
};

export const applyErrorNoCacheHeader = (
  response: RenderResponseLike,
  isErrorPage = false,
): boolean => {
  if (!isErrorPage && (response.statusCode ?? 200) < ERROR_STATUS_THRESHOLD) return false;
  response.headers ??= {};
  for (const key of Object.keys(response.headers)) {
    if (key.toLowerCase() === 'cache-control' && key !== 'cache-control') {
      delete response.headers[key];
    }
  }
  response.headers['cache-control'] = NO_STORE_CACHE_CONTROL;
  return true;
};

const readHeaderString = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join(', ');
  }
  return undefined;
};

const buildSwrCacheControlFromRule = (cacheRule: SwrCacheRuleLike): string | null => {
  const directives = ['public', 'max-age=0'];
  if (typeof cacheRule.maxAge === 'number' && cacheRule.maxAge > 0) {
    directives.push(`s-maxage=${cacheRule.maxAge}`);
  }
  if (typeof cacheRule.staleMaxAge === 'number' && cacheRule.staleMaxAge > 0) {
    directives.push(`stale-while-revalidate=${cacheRule.staleMaxAge}`);
  } else {
    directives.push('stale-while-revalidate');
  }
  return directives.length > 2 ? directives.join(', ') : null;
};

const hasSetCookieHeader = (res: MutableResponseLike): boolean => {
  const raw = res.getHeader?.('set-cookie');
  if (typeof raw === 'string') return raw.trim().length > 0;
  if (Array.isArray(raw)) return raw.length > 0;
  return false;
};

export const formatSwrBrowserCacheControl = (
  rawHeader: string | undefined,
  cacheRule: SwrCacheRuleLike | undefined,
  statusCode = OK_STATUS,
): string | null => {
  if (cacheRule?.swr !== true) return null;
  if (statusCode !== OK_STATUS && statusCode !== NOT_MODIFIED_STATUS) return null;
  if (rawHeader === undefined || rawHeader.trim().length === 0) return null;
  if (NON_SHARED_CACHE_DIRECTIVE_RE.test(rawHeader)) return null;

  // Nitro 304 响应经 handleCacheHeaders 写入浏览器 max-age=opts.maxAge，需统一改回 max-age=0 防本地缓存旧 HTML。
  if (statusCode === NOT_MODIFIED_STATUS) {
    return buildSwrCacheControlFromRule(cacheRule);
  }
  if (MAX_AGE_DIRECTIVE_RE.test(rawHeader) || !S_MAXAGE_DIRECTIVE_RE.test(rawHeader)) {
    return null;
  }
  const prefix = PUBLIC_DIRECTIVE_RE.test(rawHeader) ? 'max-age=0' : 'public, max-age=0';
  return `${prefix}, ${rawHeader}`;
};

export const enforceSwrBrowserRevalidationHeader = (
  event: CacheableEventLike,
  cacheRule: SwrCacheRuleLike | undefined,
): boolean => {
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    return false;
  }
  const res = event.node?.res;
  const statusCode = res?.statusCode ?? OK_STATUS;
  if (
    !res ||
    res.headersSent ||
    (statusCode !== OK_STATUS && statusCode !== NOT_MODIFIED_STATUS) ||
    hasSetCookieHeader(res)
  ) {
    return false;
  }
  const current = readHeaderString(res.getHeader?.('cache-control'));
  const next = formatSwrBrowserCacheControl(current, cacheRule, statusCode);
  if (next === null || next === current) {
    return false;
  }
  res.setHeader?.('cache-control', next);
  return true;
};

export const enforceErrorEventNoCacheHeader = (event: CacheableEventLike): boolean => {
  const res = event.node?.res;
  if (!res || res.headersSent || (res.statusCode ?? 200) < ERROR_STATUS_THRESHOLD) {
    return false;
  }
  res.setHeader?.('cache-control', NO_STORE_CACHE_CONTROL);
  return true;
};

const guardedResponses = new WeakSet<object>();

export const attachSwr304HeaderGuard = (
  event: CacheableEventLike,
  cacheRule: SwrCacheRuleLike | undefined,
): boolean => {
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    return false;
  }
  const res = event.node?.res;
  if (!res || typeof res.end !== 'function' || cacheRule?.swr !== true) {
    return false;
  }
  if (guardedResponses.has(res)) {
    return false;
  }
  guardedResponses.add(res);
  const originalEnd = res.end;
  // h3 handleCacheHeaders 命中 304 时会直接调用 res.end() 绕过 beforeResponse，在写头前兜底改写 max-age=0。
  res.end = function guardedEnd(this: unknown, ...args: Array<never>) {
    res.end = originalEnd;
    if (!enforceErrorEventNoCacheHeader(event)) {
      enforceSwrBrowserRevalidationHeader(event, cacheRule);
    }
    return originalEnd.apply(this, args);
  };
  return true;
};

const normalizeIfCacheable = (event: Parameters<typeof getRouteRules>[0]) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return;
  const candidatePath = event._path ?? event.node.req.url ?? '';
  if (isOgImagePath(candidatePath)) return;

  // 先用归一化后的候选路径探测大小写敏感的 Nitro routeRules，避免 /MANGA/ 或 /Feed.xml 绕过 SWR。
  const normalizedPath = normalizeCachedUrl(candidatePath);
  const probeEvent = { path: normalizedPath, _path: normalizedPath, context: {} };
  const resolvedRules = getRouteRules(probeEvent as Parameters<typeof getRouteRules>[0]);
  if (!resolvedRules.cache) return;

  if (typeof resolvedRules.cache === 'object') {
    attachSwr304HeaderGuard(event, resolvedRules.cache);
  }

  const changed = normalizeCachedRequestEvent(event, true);
  if (changed) {
    const nitroContext = (event.context._nitro ??= {});
    nitroContext.routeRules = resolvedRules;
  }
};

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    normalizeIfCacheable(event);
  });

  // H3 路由分发会在 request 钩子后按原始 URL 覆写 event._path 与 req.url，需在 SSR 渲染前再次归一化。
  nitroApp.hooks.hook('render:before', ({ event }) => {
    normalizeIfCacheable(event);
  });

  nitroApp.hooks.hook('render:response', (response, context) => {
    applyErrorNoCacheHeader(response, isNuxtErrorRenderEvent(context.event));
  });

  nitroApp.hooks.hook('beforeResponse', (event) => {
    if (enforceErrorEventNoCacheHeader(event)) return;
    const rules = getRouteRules(event);
    const cacheRule = typeof rules.cache === 'object' ? rules.cache : undefined;
    enforceSwrBrowserRevalidationHeader(event, cacheRule);
  });
});
