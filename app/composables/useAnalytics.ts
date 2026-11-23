// 前端埋点统一入口。新增事件在这里定义编码和字段，页面只在操作发生时调用。
import { uuidv7 } from 'uuidv7';

import type { CustomEventRequest, WorkEventRequest } from '#shared/dto/web/analyticsEvent';
import { getReadingSession } from '~/utils/readingAnalytics';
import type { ReadingSession } from '~/utils/readingAnalytics';
import { createSiteStayTimer } from '~/utils/siteStayAnalytics';

type AnalyticsEventInput = Omit<WorkEventRequest, 'eventId'> | Omit<CustomEventRequest, 'eventId'>;

declare global {
  interface Window {
    umami?: {
      track: (name: string, data?: Record<string, string | number>) => unknown;
    };
  }
}

/** 统计脚本可能延迟载入或被拦截，埋点失败不影响用户操作。 */
const trackUmami = async (...event: [name: string, data?: Record<string, string | number>]) => {
  if (import.meta.server) return;
  try {
    await window.umami?.track(...event);
  } catch {
    // 分享、复制和搜索不依赖统计服务。
  }
};

/** 为每次上报生成事件 ID，便于日后查询时识别同一条上报。 */
const reportAnalyticsEvent = async (input: AnalyticsEventInput) => {
  if (import.meta.server) return;

  const id = uuidv7();
  const body = { ...input, eventId: id };
  try {
    await $fetch('/api/web/analytics', {
      method: 'POST',
      body,
      keepalive: true,
      retry: 0,
    });
  } catch {
    // 采集失败时，页面交互继续运行。
  }
};

/** 详情加载成功且数据匹配当前路由时记录一次访问，刷新或重新进入会另记一次。 */
export const useWorkDetailAnalytics = (
  getLoadedId: () => number | undefined,
  getProperties?: () => WorkEventRequest['properties'],
) => {
  const route = useRoute();

  onMounted(() => {
    let reported = false;
    watch(
      [() => route.path, getLoadedId],
      ([path, id], previous) => {
        if (path !== previous[0]) reported = false;
        if (reported || !id || id !== Number(route.params.id)) return;
        reported = true;

        void reportAnalyticsEvent({
          kind: 'detail',
          id,
          properties: getProperties?.(),
        });
      },
      { immediate: true, flush: 'post' },
    );
  });
};

interface LoadedChapter {
  chapterId: number;
  workId: number;
}

/**
 * 章节加载成功后记录进入事件。尝试 ID 关联本次进入与读完，
 * 会话 ID 关联同一标签页内连续打开的章节。
 */
export const useChapterAnalytics = (getLoadedChapter: () => LoadedChapter | undefined) => {
  const route = useRoute();
  // 同一标签页切章会重新创建页面组件，会话状态需要跨页面保留。
  const session = useState<ReadingSession | null>('analytics:reading-session', () => null);
  let attempt:
    | { chapterId: number; readingAttemptId: string; readingSessionId: string }
    | undefined;
  let completed = false;

  const startAttempt = () => {
    const chapter = getLoadedChapter();
    if (!chapter || chapter.chapterId !== Number(route.params.id)) return undefined;
    if (attempt) return attempt;

    const current = getReadingSession(session.value, chapter.workId);
    session.value = current;
    attempt = {
      chapterId: chapter.chapterId,
      readingAttemptId: uuidv7(),
      readingSessionId: current.id,
    };
    void reportAnalyticsEvent({
      kind: 'chapter',
      id: attempt.chapterId,
      readingAttemptId: attempt.readingAttemptId,
      readingSessionId: attempt.readingSessionId,
    });
    return attempt;
  };

  onMounted(() => {
    watch(getLoadedChapter, startAttempt, { immediate: true, flush: 'post' });
  });

  /** 更新会话活动时间，首次到达阅读器判定的章节末尾时记录读完。 */
  const recordProgress = (atEnd: boolean) => {
    if (!import.meta.client) return;
    const current = startAttempt();
    if (!current) return;
    if (session.value?.id === current.readingSessionId) {
      session.value.lastActivityAt = Date.now();
    }
    if (!atEnd || completed) return;

    completed = true;
    void reportAnalyticsEvent({
      kind: 'chapter_complete',
      id: current.chapterId,
      readingAttemptId: current.readingAttemptId,
      readingSessionId: current.readingSessionId,
    });
  };

  return { recordProgress };
};

/** 点击作品分享入口时记录，从阅读器点击时附上所在章节。 */
export const trackWorkShare = (workId: number, chapterId?: number) => {
  void trackUmami('work_share_click', { workId });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: 'moelian.work_share_click',
    properties: chapterId === undefined ? { workId } : { workId, chapterId },
  });
};

/** 点击小说选段分享时记录作品和章节 ID。采集内容仅限这两个 ID。 */
export const trackNovelQuoteShare = (workId: number, chapterId: number) => {
  void trackUmami('novel_quote_share_click', { workId, chapterId });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: 'moelian.novel_quote_share_click',
    properties: { workId, chapterId },
  });
};

export const trackFooterEmailCopy = () => {
  void trackUmami('footer_email_copy');
};

export const trackSearchSubmit = (keyword: string) => {
  if (!keyword) return;
  void trackUmami('search_submit', { keyword });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: 'moelian.search_submit',
    properties: { keyword },
  });
};

/** 一次页面加载共用一个访问 ID，站内路由跳转继续累加前台活跃时间。 */
export const useSiteStayAnalytics = () => {
  const route = useRoute();
  let cleanup: (() => void) | undefined;

  onMounted(() => {
    const siteVisitId = uuidv7();
    const timer = createSiteStayTimer(
      (durationMs) => {
        void reportAnalyticsEvent({
          kind: 'custom',
          eventCode: 'moelian.site_stay',
          properties: { siteVisitId, durationMs },
        });
      },
      () => performance.now(),
    );
    let pageActive = true;

    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchmove'];

    const canTrack = () => {
      const admin = route.path === '/admin' || route.path.startsWith('/admin/');
      return pageActive && !admin && document.visibilityState === 'visible';
    };

    const syncVisibility = () => {
      if (!canTrack()) timer.pause();
    };

    const onActivity = (event: Event) => {
      if (event.isTrusted && canTrack()) timer.recordActivity();
    };

    const onPageHide = () => {
      pageActive = false;
      timer.pause();
    };

    const onPageShow = () => {
      pageActive = true;
      syncVisibility();
    };

    const stopWatch = watch(() => route.path, syncVisibility);
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    for (const event of activityEvents) {
      window.addEventListener(event, onActivity, { capture: true, passive: true });
    }
    // 长时间阅读也会定期保存，避免只依赖离开页面时的请求。
    const interval = window.setInterval(timer.checkpoint, 30_000);
    syncVisibility();

    cleanup = () => {
      timer.pause();
      window.clearInterval(interval);
      stopWatch();
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      for (const event of activityEvents) {
        window.removeEventListener(event, onActivity, true);
      }
    };
  });

  onBeforeUnmount(() => cleanup?.());
};
