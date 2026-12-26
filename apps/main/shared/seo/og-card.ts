const OG_IMAGE_ROUTE_PREFIX = '/_og';
export const OG_FONT_FAMILY = 'MoelianOgSerif';

export const OG_BRAND_COPY = {
  homeTitle: '研究一辈子女女关系',
  homeSubtitle: '专注漫画与小说阅读',
  sectionSubtitle: '陪你研究一辈子女女关系',
  classifyTagSubtitle: '作品分类 · 研究一辈子女女关系',
} as const;

const MAX_COVER_URL_LENGTH = 512;
const MAX_OG_REQUEST_PATH_LENGTH = 2048;
const SAFE_RELATIVE_COVER_PREFIXES = ['/icons/', '/_nuxt/'] as const;
const COVER_ASSET_PATH_PREFIX = '/Cover/';
const FORBIDDEN_OG_HTML_PARAM_RE = /(?:^|[/,]|%2c)html_/i;
const OG_DYNAMIC_OR_STATIC_PREFIX_RE = /^\/_og\/[ds]\/(.+)$/;
const OG_RESOLVER_PREFIX_RE = /^\/_og\/r(?:\/(.*))?$/;
const OG_HASH_SEGMENT_RE = /^o_[a-z0-9]+$/i;
const OG_PARAM_SEPARATOR_RE = /,(?=\w+_)/;
const OG_FILE_EXT_RE = /\.([a-z0-9]+)$/i;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const TRAILING_DOT_RE = /\.$/;

const ALLOWED_OG_DYNAMIC_PARAM_KEYS = new Set([
  'c',
  'w',
  'h',
  's',
  'p',
  'ch',
  'k',
  'variant',
  'title',
  'subtitle',
  'author',
  'group',
  'cover',
]);

// 公共后缀与云托管根域不作为同站子域共享边界，避免误信第三方租户桶或站点。
const NON_SHARED_APEX_DOMAINS = new Set([
  'myqcloud.com',
  'amazonaws.com',
  'aliyuncs.com',
  'cloudflare.com',
  'edgeone.app',
  'pages.dev',
  'vercel.app',
  'netlify.app',
  'github.io',
]);
const MULTI_PART_PUBLIC_SUFFIX_HEADS = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'org']);

const stripQueryAndHash = (rawPath: string): string => {
  const hashIndex = rawPath.indexOf('#');
  const withoutHash = hashIndex < 0 ? rawPath : rawPath.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  return queryIndex < 0 ? withoutHash : withoutHash.slice(0, queryIndex);
};

const extractSharedSiteApex = (hostname: string): string | null => {
  const normalized = hostname.trim().toLowerCase().replace(TRAILING_DOT_RE, '');
  if (!normalized || normalized === 'localhost') return null;
  if (normalized.includes(':') || IPV4_LITERAL_RE.test(normalized)) return null;
  const labels = normalized.split('.');
  if (labels.length < 2) return null;
  const apex = labels.slice(-2).join('.');
  const secondLast = labels.at(-2) ?? '';
  if (NON_SHARED_APEX_DOMAINS.has(apex) || MULTI_PART_PUBLIC_SUFFIX_HEADS.has(secondLast)) {
    return null;
  }
  return apex;
};

const parseTrustedOrigin = (raw: string | null | undefined): URL | null => {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
};

export const isOgImagePath = (rawPath: string): boolean => {
  const pathname = stripQueryAndHash(rawPath);
  return pathname === OG_IMAGE_ROUTE_PREFIX || pathname.startsWith(`${OG_IMAGE_ROUTE_PREFIX}/`);
};

/** 拦截 `/_og/` 路径中残留的废弃 `html_` 参数。 */
export const hasForbiddenOgHtmlParam = (rawPath: string): boolean => {
  const pathname = stripQueryAndHash(rawPath);
  if (!isOgImagePath(pathname)) return false;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // pass
  }
  return FORBIDDEN_OG_HTML_PARAM_RE.test(decoded);
};

/** 校验 `/_og/**` 请求路径：限制长度、仅放行 `.png` 且按白名单拦截高危渲染与缓存参数。 */
export const isSafeOgRequestPath = (rawPath: string): boolean => {
  if (!isOgImagePath(rawPath)) return true;
  if (rawPath.length > MAX_OG_REQUEST_PATH_LENGTH) return false;
  if (hasForbiddenOgHtmlParam(rawPath)) return false;

  const pathname = stripQueryAndHash(rawPath);
  const resolverMatch = OG_RESOLVER_PREFIX_RE.exec(pathname);
  if (resolverMatch) {
    const target = resolverMatch[1] ?? '';
    const extMatch = OG_FILE_EXT_RE.exec(target);
    if (extMatch && extMatch[1]?.toLowerCase() !== 'png') return false;
    return true;
  }

  const imageMatch = OG_DYNAMIC_OR_STATIC_PREFIX_RE.exec(pathname);
  if (!imageMatch) return false;
  const segmentWithExt = imageMatch[1] ?? '';
  const extMatch = OG_FILE_EXT_RE.exec(segmentWithExt);
  if (extMatch?.[1]?.toLowerCase() !== 'png') return false;

  const rawSegment = segmentWithExt.slice(0, -extMatch[0].length);
  if (rawSegment.length === 0) return false;
  let decodedSegment = rawSegment;
  try {
    decodedSegment = decodeURIComponent(rawSegment);
  } catch {
    return false;
  }

  const tokens = decodedSegment.split(OG_PARAM_SEPARATOR_RE);
  if (tokens.length === 0) return false;

  for (const token of tokens) {
    if (OG_HASH_SEGMENT_RE.test(token)) continue;
    const sepIndex = token.indexOf('_');
    if (sepIndex <= 0) return false;
    const key = token.slice(0, sepIndex);
    if (!ALLOWED_OG_DYNAMIC_PARAM_KEYS.has(key)) return false;
  }

  return true;
};

export interface OgCoverAllowedOriginsInput {
  siteUrl?: string | null;
  apiBaseUrl?: string | null;
  extraOrigins?: string | ReadonlyArray<string> | null;
}

export const resolveOgCoverAllowedOrigins = (input: OgCoverAllowedOriginsInput): Array<string> => {
  const rawList: Array<string | null | undefined> = [input.siteUrl, input.apiBaseUrl];
  const { extraOrigins } = input;
  if (typeof extraOrigins === 'string') {
    rawList.push(...extraOrigins.split(','));
  } else if (extraOrigins) {
    rawList.push(...extraOrigins);
  }

  const origins = new Set<string>();
  for (const candidate of rawList) {
    const parsed = parseTrustedOrigin(candidate);
    if (parsed) origins.add(parsed.origin);
  }
  return [...origins];
};

export interface SanitizeOgCoverUrlOptions {
  allowedOrigins?: ReadonlyArray<string>;
}

/** 仅允许静态白名单相对路径、信任 Origin 或同主域 `/Cover/` 封面 URL，杜绝开放代理与递归拉取。 */
export const sanitizeOgCoverUrl = (
  rawUrl: unknown,
  options: SanitizeOgCoverUrlOptions = {},
): string | null => {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_COVER_URL_LENGTH) return null;
  if (trimmed.includes('?') || trimmed.includes('#')) return null;

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.includes('..')) return null;
    return SAFE_RELATIVE_COVER_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
      ? trimmed
      : null;
  }

  const parsed = parseTrustedOrigin(trimmed);
  if (!parsed || parsed.username || parsed.password) return null;

  const allowedOrigins = new Set<string>();
  const allowedApexes = new Set<string>();
  for (const origin of options.allowedOrigins ?? []) {
    const parsedOrigin = parseTrustedOrigin(origin);
    if (!parsedOrigin) continue;
    allowedOrigins.add(parsedOrigin.origin);
    const apex = extractSharedSiteApex(parsedOrigin.hostname);
    if (apex) allowedApexes.add(apex);
  }

  if (allowedOrigins.has(parsed.origin)) return parsed.href;

  if (parsed.pathname.startsWith(COVER_ASSET_PATH_PREFIX)) {
    const candidateHost = parsed.hostname.toLowerCase();
    for (const apex of allowedApexes) {
      if (candidateHost === apex || candidateHost.endsWith(`.${apex}`)) {
        return parsed.href;
      }
    }
  }

  return null;
};
