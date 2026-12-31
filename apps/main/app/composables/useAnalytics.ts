import { uuidv7 } from 'uuidv7';

import type { RecommendationAttribution } from '@moelian/contracts/common';
import {
  ANALYTICS_EVENT_BATCH_MAX_SIZE,
  CUSTOM_ANALYTICS_EVENT_CODES,
} from '@moelian/contracts/public';
import type {
  PublicAnalyticsEventBody,
  PublicWorkAnalyticsEventBody,
} from '@moelian/contracts/public';
import type { PublicApiClient } from '~/composables/usePublicApi';
import {
  getWorkRecommendationAttribution,
  setWorkRecommendationAttribution,
} from '~/lib/recommendations/attribution';
import type { RecommendationAttributionMap } from '~/lib/recommendations/attribution';
import type { ReadingSession } from '~/utils/readingAnalytics';

/** 统计脚本可能延迟载入或被拦截，埋点失败不影响用户操作。 */
const trackUmami = async (...event: [name: string, data?: Record<string, string | number>]) => {
  if (import.meta.server) return;
  try {
    await window.umami?.track(...event);
  } catch {
    // pass
  }
};

const reportAnalyticsEvent = async (body: PublicAnalyticsEventBody, client: PublicApiClient) => {
  if (import.meta.server) return;

  try {
    await client.analytics.record({ body }, { context: { keepalive: true } });
  } catch {
    // pass
  }
};

const reportAnalyticsBatch = async (
  events: Array<PublicAnalyticsEventBody>,
  client: PublicApiClient,
) => {
  if (import.meta.server || events.length === 0) return;

  const chunks: Array<Array<PublicAnalyticsEventBody>> = [];
  for (let i = 0; i < events.length; i += ANALYTICS_EVENT_BATCH_MAX_SIZE) {
    chunks.push(events.slice(i, i + ANALYTICS_EVENT_BATCH_MAX_SIZE));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        await client.analytics.recordBatch(
          { body: { events: chunk } },
          { context: { keepalive: true } },
        );
      } catch {
        // pass
      }
    }),
  );
};

const useRecommendationAttributionState = () =>
  useState<RecommendationAttributionMap>('analytics:rec-attribution', () => ({}));

const trackFooterEmailCopy = () => {
  void trackUmami('footer_email_copy');
};

export const useAnalytics = () => {
  const publicApi = usePublicApi();
  const attributionState = useRecommendationAttributionState();

  const trackWorkShare = (workId: number, chapterId?: number) => {
    void trackUmami('work_share_click', { workId });
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'custom',
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
        workId,
        chapterId,
        properties: chapterId === undefined ? { workId } : { workId, chapterId },
      },
      publicApi,
    );
  };

  /** 点击小说选段分享时记录作品和章节 ID。采集内容仅限这两个 ID。 */
  const trackNovelQuoteShare = (workId: number, chapterId: number) => {
    void trackUmami('novel_quote_share_click', { workId, chapterId });
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'custom',
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
        workId,
        chapterId,
        properties: { workId, chapterId },
      },
      publicApi,
    );
  };

  const trackSearchSubmit = (keyword: string) => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    void trackUmami('search_submit', { keyword: trimmed });
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'custom',
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit,
        properties: { keyword: trimmed },
      },
      publicApi,
    );
  };

  const trackRecommendationImpressions = (
    entries: ReadonlyArray<{ workId: number; attribution: RecommendationAttribution }>,
  ) => {
    if (entries.length === 0) return;
    const events: Array<PublicAnalyticsEventBody> = entries.map((entry) => ({
      eventId: uuidv7(),
      kind: 'custom',
      eventCode: CUSTOM_ANALYTICS_EVENT_CODES.recImpression,
      workId: entry.workId,
      properties: entry.attribution,
    }));
    void reportAnalyticsBatch(events, publicApi);
  };

  const trackRecommendationClick = (workId: number, attribution: RecommendationAttribution) => {
    if (import.meta.client) {
      attributionState.value = setWorkRecommendationAttribution(
        attributionState.value,
        workId,
        attribution,
      );
    }
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'custom',
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.recClick,
        workId,
        properties: attribution,
      },
      publicApi,
    );
  };

  return {
    trackWorkShare,
    trackNovelQuoteShare,
    trackFooterEmailCopy,
    trackSearchSubmit,
    trackRecommendationImpressions,
    trackRecommendationClick,
  };
};

/** 详情加载成功且数据匹配当前路由时记录一次访问，刷新或重新进入会另记一次。 */
export const useWorkDetailAnalytics = (
  getLoadedId: () => number | undefined,
  getProperties?: () => PublicWorkAnalyticsEventBody['properties'],
) => {
  const route = useRoute();
  const publicApi = usePublicApi();
  const attributionState = useRecommendationAttributionState();

  onMounted(() => {
    let reported = false;
    watch(
      [() => route.path, getLoadedId],
      ([path, id], previous) => {
        if (path !== previous[0]) reported = false;
        const routeId = 'id' in route.params ? Number(route.params.id) : Number.NaN;
        if (reported || !id || id !== routeId) return;
        reported = true;

        const attribution = getWorkRecommendationAttribution(attributionState.value, id);
        void reportAnalyticsEvent(
          {
            eventId: uuidv7(),
            kind: 'detail',
            id,
            properties: getProperties?.(),
            ...(attribution ? { attribution } : {}),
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
export const useChapterAnalytics = (
  getLoadedChapter: () => LoadedChapter | undefined,
  options?: { allowSeamlessChapterChange?: boolean },
) => {
  const route = useRoute();
  const publicApi = usePublicApi();
  const attributionState = useRecommendationAttributionState();
  // 同一标签页切章会重新创建页面组件，会话状态需要跨页面保留。
  const session = useState<ReadingSession | null>('analytics:reading-session', () => null);
  const attemptsByChapter = new Map<
    number,
    {
      chapterId: number;
      workId: number;
      readingAttemptId: string;
      readingSessionId: string;
      attribution?: RecommendationAttribution;
    }
  >();
  const completedChapterIds = new Set<number>();

  const startAttempt = () => {
    const chapter = getLoadedChapter();
    if (!chapter) return undefined;
    if (!options?.allowSeamlessChapterChange) {
      const routeId = 'id' in route.params ? Number(route.params.id) : Number.NaN;
      if (chapter.chapterId !== routeId) return undefined;
    }
    const existing = attemptsByChapter.get(chapter.chapterId);
    if (existing) return existing;

    const current = getReadingSession(session.value, chapter.workId);
    session.value = current;
    const attribution = getWorkRecommendationAttribution(attributionState.value, chapter.workId);
    const created = {
      chapterId: chapter.chapterId,
      workId: chapter.workId,
      readingAttemptId: uuidv7(),
      readingSessionId: current.id,
      ...(attribution ? { attribution } : {}),
    };
    attemptsByChapter.set(chapter.chapterId, created);
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'chapter',
        id: created.chapterId,
        readingAttemptId: created.readingAttemptId,
        readingSessionId: created.readingSessionId,
        ...(created.attribution ? { attribution: created.attribution } : {}),
      },
      publicApi,
    );
    return created;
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
    if (!atEnd || completedChapterIds.has(current.chapterId)) return;

    completedChapterIds.add(current.chapterId);
    void reportAnalyticsEvent(
      {
        eventId: uuidv7(),
        kind: 'chapter_complete',
        id: current.chapterId,
        readingAttemptId: current.readingAttemptId,
        readingSessionId: current.readingSessionId,
        ...(current.attribution ? { attribution: current.attribution } : {}),
      },
      publicApi,
    );
  };

  return { recordProgress };
};
