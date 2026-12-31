import { resolveSiteOrigin } from '../utils/site-origin.ts';

const MULTI_SLASH_RE = /\/{2,}/g;
const TRAILING_SLASHES_RE = /\/+$/;
const PERCENT_OR_PLAIN_RE = /(%[0-9a-f]{2})|([^%]+)/gi;

const ROBOTS_DISALLOWED_QUERY_PARAMS = [
  'key',
  'tags',
  'type',
  'tab',
  'sort',
  'length',
  'status',
  'page',
] as const;

export const ROBOTS_DISALLOWED_PATHS: ReadonlyArray<string> = (['?', '&'] as const).flatMap(
  (separator) => ROBOTS_DISALLOWED_QUERY_PARAMS.map((param) => `/*${separator}${param}=`),
);

/** 清洗路径：剥离查询串与锚点、合并重复斜杠、去非根尾斜杠，并统一非转义 ASCII 大小写。 */
export const normalizeCanonicalPath = (rawPath: string): string => {
  const hashIndex = rawPath.indexOf('#');
  const withoutHash = hashIndex < 0 ? rawPath : rawPath.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const pathname = (queryIndex < 0 ? withoutHash : withoutHash.slice(0, queryIndex)).trim();
  const prefixed = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const collapsed = prefixed.replace(MULTI_SLASH_RE, '/');
  const trimmed = collapsed.length > 1 ? collapsed.replace(TRAILING_SLASHES_RE, '') : collapsed;
  const normalized = trimmed.length > 0 ? trimmed : '/';
  return normalized.replace(PERCENT_OR_PLAIN_RE, (_, encoded?: string, plain?: string) =>
    encoded ? encoded.toUpperCase() : (plain ?? '').toLowerCase(),
  );
};

export const buildCanonicalUrl = (origin: string, rawPath: string): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const canonicalPath = normalizeCanonicalPath(rawPath);
  return `${normalizedOrigin}${canonicalPath}`;
};
