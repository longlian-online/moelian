interface MutableRequestLike {
  url?: string;
  originalUrl?: string;
}

interface CacheableEventLike {
  method?: string;
  _path?: string;
  node?: {
    req?: MutableRequestLike;
  };
}

interface RenderResponseLike {
  statusCode?: number;
  headers?: Record<string, unknown>;
}

export const stripQueryFromUrl = (raw: string): string => {
  const queryIndex = raw.indexOf('?');
  if (queryIndex < 0) return raw;
  return queryIndex === 0 ? '/' : raw.slice(0, queryIndex);
};

export const normalizeCachedRequestEvent = (
  event: CacheableEventLike,
  hasCacheRule: boolean,
): boolean => {
  if (!hasCacheRule) return false;
  if (event.method !== 'GET' && event.method !== 'HEAD') return false;

  let changed = false;
  if (typeof event._path === 'string') {
    const stripped = stripQueryFromUrl(event._path);
    if (stripped !== event._path) {
      event._path = stripped;
      changed = true;
    }
  }

  const req = event.node?.req;
  if (req) {
    if (typeof req.url === 'string') {
      const stripped = stripQueryFromUrl(req.url);
      if (stripped !== req.url) {
        req.url = stripped;
        changed = true;
      }
    }
    if (typeof req.originalUrl === 'string') {
      const stripped = stripQueryFromUrl(req.originalUrl);
      if (stripped !== req.originalUrl) {
        req.originalUrl = stripped;
        changed = true;
      }
    }
  }

  return changed;
};

export const applyErrorNoCacheHeader = (response: RenderResponseLike): boolean => {
  if ((response.statusCode ?? 200) < 400) return false;
  response.headers ??= {};
  for (const key of Object.keys(response.headers)) {
    if (key.toLowerCase() === 'cache-control' && key !== 'cache-control') {
      delete response.headers[key];
    }
  }
  response.headers['cache-control'] = 'no-store';
  return true;
};

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    const hasCacheRule = Boolean(getRouteRules(event).cache);
    normalizeCachedRequestEvent(event, hasCacheRule);
  });

  nitroApp.hooks.hook('render:response', (response) => {
    applyErrorNoCacheHeader(response);
  });
});
