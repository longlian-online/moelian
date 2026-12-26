import { isOgImagePath } from '#shared/seo/og-card';

const ERROR_STATUS_THRESHOLD = 400;
const NO_STORE_CACHE_CONTROL = 'no-store';
const MULTI_SLASH_RE = /\/{2,}/g;
const TRAILING_SLASHES_RE = /\/+$/;

interface MutableRequestLike {
  url?: string;
  originalUrl?: string;
}

interface MutableResponseLike {
  statusCode?: number;
  headersSent?: boolean;
  setHeader?: (name: string, value: string) => unknown;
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

export const enforceErrorEventNoCacheHeader = (event: CacheableEventLike): boolean => {
  const res = event.node?.res;
  if (!res || res.headersSent || (res.statusCode ?? 200) < ERROR_STATUS_THRESHOLD) {
    return false;
  }
  res.setHeader?.('cache-control', NO_STORE_CACHE_CONTROL);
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
    enforceErrorEventNoCacheHeader(event);
  });
});
