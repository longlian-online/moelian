import { uuidv7 } from 'uuidv7';

import { CUSTOM_ANALYTICS_EVENT_CODES } from '@moelian/contracts/public';
import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';
import type { PublicApiClient } from '~/composables/usePublicApi';
import type { ReadingSession } from '~/utils/readingAnalytics';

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
    // pass
  }
};

const reportAnalyticsEvent = async (
  body: PublicAnalyticsEventBody,
  client: PublicApiClient = usePublicApi(),
) => {
  if (import.meta.server) return;

  try {
    await client.analytics.record({ body }, { context: { keepalive: true } });
  } catch {
    // pass
  }
};

/** 详情加载成功且数据匹配当前路由时记录一次访问，刷新或重新进入会另记一次。 */
export const useWorkDetailAnalytics = (
  getLoadedId: () => number | undefined,
  getProperties?: () => PublicWorkAnalyticsEventBody['properties'],
) => {
  const route = useRoute();
  const publicApi = usePublicApi();

  onMounted(() => {
    let reported = false;
    watch(
      [() => route.path, getLoadedId],
      ([path, id], previous) => {
        if (path !== previous[0]) reported = false;
        if (reported || !id || id !== Number(route.params.id)) return;
        reported = true;

        void reportAnalyticsEvent(
          {
            eventId: uuidv7(),
            kind: 'detail',
            id,
            properties: getProperties?.(),
          },
          publicApi,
        );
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
  const publicApi = usePublicApi();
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
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'chapter',
        id: attempt.chapterId,
        readingAttemptId: attempt.readingAttemptId,
        readingSessionId: attempt.readingSessionId,
      },
      publicApi,
    );
    return attempt;
  };

  onMounted(() => {
    watch(getLoadedChapter, startAttempt, { immediate: true, flush: 'post' });
  });

  const recordProgress = (atEnd: boolean) => {
    if (!import.meta.client) return;
    const current = startAttempt();
    if (!current) return;
    if (session.value?.id === current.readingSessionId) {
      session.value.lastActivityAt = Date.now();
    }
    if (!atEnd || completed) return;

    completed = true;
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'chapter_complete',
        id: current.chapterId,
        readingAttemptId: current.readingAttemptId,
        readingSessionId: current.readingSessionId,
      },
      publicApi,
    );
  };

  return { recordProgress };
};

export const trackWorkShare = (workId: number, chapterId?: number) => {
  void trackUmami('work_share_click', { workId });
  void reportAnalyticsEvent({
    eventId: uuidv7(),
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
    workId,
    chapterId,
    properties: chapterId === undefined ? { workId } : { workId, chapterId },
  });
};

/** 点击小说选段分享时记录作品和章节 ID。采集内容仅限这两个 ID。 */
export const trackNovelQuoteShare = (workId: number, chapterId: number) => {
  void trackUmami('novel_quote_share_click', { workId, chapterId });
  void reportAnalyticsEvent({
    eventId: uuidv7(),
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
    workId,
    chapterId,
    properties: { workId, chapterId },
  });
};

export const trackFooterEmailCopy = () => {
  void trackUmami('footer_email_copy');
};

export const trackSearchSubmit = (keyword: string) => {
  const trimmed = keyword.trim();
  if (!trimmed) return;
  void trackUmami('search_submit', { keyword: trimmed });
  void reportAnalyticsEvent({
    eventId: uuidv7(),
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit,
    properties: { keyword: trimmed },
  });
};

/** 一次页面加载共用一个访问 ID，站内路由跳转继续累加前台活跃时间。 */
export const useSiteStayAnalytics = () => {
  const publicApi = usePublicApi();
  let cleanup: (() => void) | undefined;

  onMounted(() => {
    const siteVisitId = uuidv7();
    const timer = createSiteStayTimer(
      (durationMs) => {
        void reportAnalyticsEvent(
          {
            eventId: uuidv7(),
            kind: 'custom',
            eventCode: CUSTOM_ANALYTICS_EVENT_CODES.siteStay,
            properties: { siteVisitId, durationMs },
          },
          publicApi,
        );
      },
      () => performance.now(),
    );
    let pageActive = true;

    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchmove'];

    const canTrack = () => pageActive && document.visibilityState === 'visible';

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
