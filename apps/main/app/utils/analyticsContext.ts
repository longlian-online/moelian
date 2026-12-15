import { uuidv7 } from 'uuidv7';

import { DAY_MS } from '@moelian/contracts/common';
import type {
  AnalyticsDeviceType,
  AnalyticsEntryPageType,
  AnalyticsReaderMode,
  AnalyticsReferrerType,
} from '@moelian/contracts/public';

export const ANALYTICS_VISITOR_STORAGE_KEY = 'moelian:analytics-visitor:v1';
const READING_PROGRESS_STORAGE_KEY = 'moelian:reading-progress:v1';
export const VISIT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORK_DETAIL_PATH_RE = /^\/(?:manga|novel)\/\d+\/?$/;

export interface AnalyticsStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

interface StoredVisitorRecord {
  version: 1;
  visitorId: string;
  lastVisitAt: number;
}

export interface VisitorSessionResolution {
  visitorId: string | undefined;
  isReturningVisitor: boolean;
  daysSinceLastVisit: number | null;
}

export interface AnalyticsVisitSession {
  visitId: string;
  lastActivityAt: number;
  visitorId: string | undefined;
  isReturningVisitor: boolean;
  daysSinceLastVisit: number | null;
  sessionStartReported: boolean;
  landingConsumed: boolean;
}

const SEARCH_ENGINE_DOMAIN_SUFFIXES = [
  'baidu.com',
  'bing.com',
  'duckduckgo.com',
  'sogou.com',
  'so.com',
  'ecosia.org',
  'kagi.com',
  'yandex.com',
  'yandex.ru',
  'yahoo.com',
  'yahoo.co.jp',
];

const GOOGLE_HOST_RE = /(?:^|\.)google\.[a-z.]+$/i;

const SOCIAL_DOMAIN_SUFFIXES = [
  'tieba.baidu.com',
  'weibo.com',
  'weibo.cn',
  'bilibili.com',
  'b23.tv',
  'xiaohongshu.com',
  'xhslink.com',
  'zhihu.com',
  'douban.com',
  'qq.com',
  't.co',
  'twitter.com',
  'x.com',
  'reddit.com',
  'discord.com',
  'discordapp.com',
  'telegram.org',
  't.me',
  'facebook.com',
  'instagram.com',
  'threads.net',
  'mastodon.social',
  'pixiv.net',
  'lofter.com',
  'yamibo.com',
];

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value);

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const resolveBrowserLocalStorage = (): AnalyticsStorageLike | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const readStoredVisitorRecord = (
  storage: AnalyticsStorageLike | null,
): StoredVisitorRecord | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ANALYTICS_VISITOR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVisitorRecord>;
    if (
      parsed.version !== 1 ||
      !isUuid(parsed.visitorId) ||
      !isFiniteNonNegative(parsed.lastVisitAt)
    ) {
      return null;
    }
    return {
      version: 1,
      visitorId: parsed.visitorId,
      lastVisitAt: parsed.lastVisitAt,
    };
  } catch {
    return null;
  }
};

export const resolveVisitorSession = (
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
  now = Date.now(),
): VisitorSessionResolution => {
  if (!storage) {
    return {
      visitorId: undefined,
      isReturningVisitor: false,
      daysSinceLastVisit: null,
    };
  }

  const existing = readStoredVisitorRecord(storage);
  if (existing) {
    const daysSinceLastVisit = Math.max(0, Math.floor((now - existing.lastVisitAt) / DAY_MS));
    try {
      storage.setItem(
        ANALYTICS_VISITOR_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          visitorId: existing.visitorId,
          lastVisitAt: now,
        } satisfies StoredVisitorRecord),
      );
    } catch {
      // pass
    }
    return {
      visitorId: existing.visitorId,
      isReturningVisitor: true,
      daysSinceLastVisit,
    };
  }

  const visitorId = uuidv7();
  try {
    storage.setItem(
      ANALYTICS_VISITOR_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        visitorId,
        lastVisitAt: now,
      } satisfies StoredVisitorRecord),
    );
    return {
      visitorId,
      isReturningVisitor: false,
      daysSinceLastVisit: null,
    };
  } catch {
    return {
      visitorId: undefined,
      isReturningVisitor: false,
      daysSinceLastVisit: null,
    };
  }
};

export const getOrCreateVisitorId = (
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
  now = Date.now(),
): string | undefined => {
  const existing = readStoredVisitorRecord(storage);
  if (existing) return existing.visitorId;
  return resolveVisitorSession(storage, now).visitorId;
};

export const advanceVisitSession = (
  previous: AnalyticsVisitSession | null,
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
  now = Date.now(),
): AnalyticsVisitSession => {
  if (previous && now - previous.lastActivityAt < VISIT_IDLE_TIMEOUT_MS) {
    previous.lastActivityAt = now;
    previous.visitorId ??= getOrCreateVisitorId(storage, now);
    return previous;
  }

  const visitor = resolveVisitorSession(storage, now);
  return {
    visitId: uuidv7(),
    lastActivityAt: now,
    visitorId: visitor.visitorId,
    isReturningVisitor: visitor.isReturningVisitor,
    daysSinceLastVisit: visitor.daysSinceLastVisit,
    sessionStartReported: false,
    landingConsumed: false,
  };
};

// 仅在浏览器标签页内维护当前访问会话；SSR 分支直接短路不读写该引用。
let clientVisitSession: AnalyticsVisitSession | null = null;

export const ensureClientVisitSession = (
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
  now = Date.now(),
): AnalyticsVisitSession | null => {
  if (typeof window === 'undefined') return null;
  clientVisitSession = advanceVisitSession(clientVisitSession, storage, now);
  return clientVisitSession;
};

export const getOrCreateVisitId = (
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
  now = Date.now(),
): string | undefined => ensureClientVisitSession(storage, now)?.visitId;

const matchesDomainSuffix = (hostname: string, suffixes: ReadonlyArray<string>): boolean =>
  suffixes.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));

/** 仅解析外部 referrer 的 hostname 归类，丢弃完整路径与查询参数以防隐私 token 泄露。 */
export const classifyReferrer = (
  referrer: string | null | undefined,
  siteOrigin?: string | null,
): AnalyticsReferrerType => {
  const trimmed = referrer?.trim();
  if (!trimmed) return 'direct';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'direct';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'direct';
  }

  if (siteOrigin) {
    try {
      if (parsed.origin === new URL(siteOrigin).origin) {
        return 'direct';
      }
    } catch {
      // pass
    }
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return 'direct';

  // 先匹配贴吧等社媒子域名，再匹配通用搜索引擎主域。
  if (matchesDomainSuffix(hostname, SOCIAL_DOMAIN_SUFFIXES)) {
    return 'social';
  }
  if (
    GOOGLE_HOST_RE.test(hostname) ||
    hostname === 'search.brave.com' ||
    matchesDomainSuffix(hostname, SEARCH_ENGINE_DOMAIN_SUFFIXES)
  ) {
    return 'search_engine';
  }

  return 'external';
};

export const resolveMangaReaderMode = (
  doublePage: boolean,
  scrollDirection: boolean,
  readingMode: boolean,
): Exclude<AnalyticsReaderMode, 'novel_scroll'> => {
  if (doublePage) {
    return readingMode ? 'manga_double_rtl' : 'manga_double_ltr';
  }
  if (!scrollDirection) {
    return 'manga_vertical';
  }
  return readingMode ? 'manga_single_rtl' : 'manga_single_ltr';
};

export const resolveDeviceType = (isMobile: boolean): AnalyticsDeviceType =>
  isMobile ? 'mobile' : 'desktop';

export const resolveEntryPageType = (pathname: string): AnalyticsEntryPageType => {
  if (pathname === '/' || pathname === '/manga') return 'manga_shelf';
  if (pathname === '/novel') return 'novel_shelf';
  if (pathname.startsWith('/manga/chapter/') || pathname.startsWith('/novel/chapter/')) {
    return 'chapter_reader';
  }
  if (WORK_DETAIL_PATH_RE.test(pathname)) return 'work_detail';
  if (pathname === '/search') return 'search';
  if (pathname === '/classify' || pathname.startsWith('/classify/')) return 'classify';
  if (pathname === '/contact') return 'contact';
  if (pathname === '/setting') return 'setting';
  return 'other';
};

export const countSavedProgressChapters = (
  storage: AnalyticsStorageLike | null = resolveBrowserLocalStorage(),
): number => {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(READING_PROGRESS_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { version?: unknown; records?: unknown };
    if (parsed.version !== 1 || typeof parsed.records !== 'object' || parsed.records === null) {
      return 0;
    }
    return Object.keys(parsed.records).length;
  } catch {
    return 0;
  }
};

export const detectPwaStandalone = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }
    return (
      'standalone' in window.navigator &&
      (window.navigator as Navigator & { standalone?: unknown }).standalone === true
    );
  } catch {
    return false;
  }
};
