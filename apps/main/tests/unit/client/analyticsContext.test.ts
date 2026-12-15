import { describe, expect, it } from 'vitest';

import { DAY_MS } from '@moelian/contracts/common';
import {
  advanceVisitSession,
  ANALYTICS_VISITOR_STORAGE_KEY,
  classifyReferrer,
  countSavedProgressChapters,
  getOrCreateVisitorId,
  resolveDeviceType,
  resolveEntryPageType,
  resolveMangaReaderMode,
  resolveVisitorSession,
  VISIT_IDLE_TIMEOUT_MS,
} from '~/utils/analyticsContext';
import type { AnalyticsStorageLike } from '~/utils/analyticsContext';

const UUID_FORMAT_RE = /^[0-9a-f-]{36}$/i;

const createMemoryStorage = (initial: Record<string, string> = {}): AnalyticsStorageLike => {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
};

describe('analyticsContext', () => {
  it('首次访问生成随机 visitorId 并落存，跨日回访准确计算 isReturningVisitor 与 daysSinceLastVisit', () => {
    const storage = createMemoryStorage();
    const t0 = 1_765_000_000_000;

    const first = resolveVisitorSession(storage, t0);
    expect(first.visitorId).toMatch(UUID_FORMAT_RE);
    expect(first.isReturningVisitor).toBe(false);
    expect(first.daysSinceLastVisit).toBeNull();

    // 同一访问中读取不会改变 visitorId，也不会把首次访问覆盖成老访客
    expect(getOrCreateVisitorId(storage, t0 + 1000)).toBe(first.visitorId);

    const returning = resolveVisitorSession(storage, t0 + 3 * DAY_MS + 5000);
    expect(returning).toEqual({
      visitorId: first.visitorId,
      isReturningVisitor: true,
      daysSinceLastVisit: 3,
    });
  });

  it('无痕模式或 localStorage 异常时静默降级为 undefined，不抛错不影响阅读', () => {
    const throwingStorage: AnalyticsStorageLike = {
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('QuotaExceeded', 'QuotaExceededError');
      },
    };

    expect(getOrCreateVisitorId(null)).toBeUndefined();
    expect(getOrCreateVisitorId(throwingStorage)).toBeUndefined();
    expect(resolveVisitorSession(throwingStorage)).toEqual({
      visitorId: undefined,
      isReturningVisitor: false,
      daysSinceLastVisit: null,
    });

    const corrupted = createMemoryStorage({
      [ANALYTICS_VISITOR_STORAGE_KEY]: '{"version":1,"visitorId":"not-a-uuid"}',
    });
    const repaired = resolveVisitorSession(corrupted, 10_000);
    expect(repaired.visitorId).toMatch(UUID_FORMAT_RE);
    expect(repaired.isReturningVisitor).toBe(false);
  });

  it('访问会话 30 分钟内复用同一 visitId，超时闲置后自动轮换并重新快照回访状态', () => {
    const storage = createMemoryStorage();
    const s1 = advanceVisitSession(null, storage, 1_000);
    s1.sessionStartReported = true;
    s1.landingConsumed = true;

    const s2 = advanceVisitSession(s1, storage, 1_000 + VISIT_IDLE_TIMEOUT_MS - 1);
    expect(s2.visitId).toBe(s1.visitId);
    expect(s2.sessionStartReported).toBe(true);
    expect(s2.isReturningVisitor).toBe(false);

    const rotated = advanceVisitSession(s2, storage, s2.lastActivityAt + VISIT_IDLE_TIMEOUT_MS);
    expect(rotated.visitId).not.toBe(s1.visitId);
    expect(rotated.visitorId).toBe(s1.visitorId);
    expect(rotated.isReturningVisitor).toBe(true);
    expect(rotated.daysSinceLastVisit).toBe(0);
    expect(rotated.sessionStartReported).toBe(false);
    expect(rotated.landingConsumed).toBe(false);
  });

  it('脱敏归类外部 Referrer hostname，同源、空值或非法协议统一记为 direct', () => {
    const origin = 'https://moelian.online';

    expect(classifyReferrer('', origin)).toBe('direct');
    expect(classifyReferrer(undefined, origin)).toBe('direct');
    expect(classifyReferrer('https://moelian.online/manga/12?token=secret', origin)).toBe('direct');
    expect(classifyReferrer('javascript:alert(1)', origin)).toBe('direct');

    expect(classifyReferrer('https://www.google.co.jp/search?q=yuri', origin)).toBe(
      'search_engine',
    );
    expect(classifyReferrer('https://www.baidu.com/link?url=secret', origin)).toBe('search_engine');
    expect(classifyReferrer('https://cn.bing.com/', origin)).toBe('search_engine');

    // 百度贴吧子域优先归入社媒而非搜索引擎
    expect(classifyReferrer('https://tieba.baidu.com/p/123456', origin)).toBe('social');
    expect(classifyReferrer('https://t.co/xyz?private_token=123', origin)).toBe('social');
    expect(classifyReferrer('https://m.weibo.cn/detail/1', origin)).toBe('social');
    expect(classifyReferrer('https://bbs.yamibo.com/thread-1-1-1.html', origin)).toBe('social');

    expect(classifyReferrer('https://blog.example.org/post?secret=1', origin)).toBe('external');
  });

  it('准确派生漫画阅读模式、着陆页面类型、设备枚举与本地已存进度章数', () => {
    expect(resolveMangaReaderMode(false, false, false)).toBe('manga_vertical');
    expect(resolveMangaReaderMode(false, false, true)).toBe('manga_vertical');
    expect(resolveMangaReaderMode(false, true, false)).toBe('manga_single_ltr');
    expect(resolveMangaReaderMode(false, true, true)).toBe('manga_single_rtl');
    expect(resolveMangaReaderMode(true, true, false)).toBe('manga_double_ltr');
    expect(resolveMangaReaderMode(true, true, true)).toBe('manga_double_rtl');

    expect(resolveDeviceType(true)).toBe('mobile');
    expect(resolveDeviceType(false)).toBe('desktop');

    expect(resolveEntryPageType('/')).toBe('manga_shelf');
    expect(resolveEntryPageType('/manga')).toBe('manga_shelf');
    expect(resolveEntryPageType('/novel')).toBe('novel_shelf');
    expect(resolveEntryPageType('/manga/42')).toBe('work_detail');
    expect(resolveEntryPageType('/novel/99')).toBe('work_detail');
    expect(resolveEntryPageType('/manga/chapter/101')).toBe('chapter_reader');
    expect(resolveEntryPageType('/novel/chapter/202')).toBe('chapter_reader');
    expect(resolveEntryPageType('/search')).toBe('search');
    expect(resolveEntryPageType('/classify')).toBe('classify');
    expect(resolveEntryPageType('/classify/3')).toBe('classify');
    expect(resolveEntryPageType('/contact')).toBe('contact');
    expect(resolveEntryPageType('/setting')).toBe('setting');
    expect(resolveEntryPageType('/unknown')).toBe('other');

    const storage = createMemoryStorage({
      'moelian:reading-progress:v1': JSON.stringify({
        version: 1,
        records: { 'manga:1': {}, 'novel:2': {}, 'manga:3': {} },
      }),
    });
    expect(countSavedProgressChapters(storage)).toBe(3);
    expect(countSavedProgressChapters(null)).toBe(0);
  });
});
