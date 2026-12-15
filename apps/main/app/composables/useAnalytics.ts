import { uuidv7 } from 'uuidv7';

import type { ReaderClassificationScene } from '@moelian/contracts/common';
import { CUSTOM_ANALYTICS_EVENT_CODES } from '@moelian/contracts/public';
import type {
  AnalyticsChapterEntryAction,
  AnalyticsChapterExitReason,
  AnalyticsClassificationAction,
  AnalyticsContentTypeFilter,
  AnalyticsDetailEntrySource,
  AnalyticsDeviceType,
  AnalyticsReaderMode,
  AnalyticsSearchTrigger,
  AnalyticsShareKind,
  AnalyticsShareMethod,
  AnalyticsShareSurface,
  AnalyticsSourceSlot,
  ListViewAnalyticsProperties,
  PublicAnalyticsEventBody,
  ReaderSettingChangeProperties,
} from '@moelian/contracts/public';
import type { PublicApiClient } from '~/composables/usePublicApi';
import type { AnalyticsVisitSession } from '~/utils/analyticsContext';
import type { ChapterAttemptProgressInput, ReadingSession } from '~/utils/readingAnalytics';

declare global {
  interface Window {
    umami?: {
      track: (name: string, data?: Record<string, string | number>) => unknown;
    };
  }
}

const NAV_ATTRIBUTION_TTL_MS = 15_000;
const LIVE_SEARCH_REPORT_DEBOUNCE_MS = 1_000;
const CHAPTER_STAY_TICK_MS = 1_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

interface PendingWorkDetailNavigation {
  entrySource: AnalyticsDetailEntrySource;
  fromWorkId?: number;
  targetWorkId?: number;
  timestamp: number;
}

interface PendingChapterEntry {
  entryAction: AnalyticsChapterEntryAction;
  timestamp: number;
}

interface PendingChapterExit {
  exitReason: AnalyticsChapterExitReason;
  timestamp: number;
}

interface PendingSearchSubmitIntent {
  keyword: string;
  timestamp: number;
}

let pendingWorkDetailNav: PendingWorkDetailNavigation | null = null;
let pendingChapterEntry: PendingChapterEntry | null = null;
let pendingChapterExit: PendingChapterExit | null = null;
let pendingSearchIntent: PendingSearchSubmitIntent | null = null;
const searchSubmitGuard = createSearchSubmitGuard();

/** 统计脚本可能延迟载入或被拦截，埋点失败不影响用户操作。 */
const trackUmami = async (...event: [name: string, data?: Record<string, string | number>]) => {
  if (import.meta.server) return;
  try {
    await window.umami?.track(...event);
  } catch {
    // pass
  }
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type AnalyticsEventPayload = DistributiveOmit<
  PublicAnalyticsEventBody,
  'eventId' | 'visitId' | 'visitorId'
>;

const reportSessionStartIfNeeded = (
  session: AnalyticsVisitSession,
  deviceType: AnalyticsDeviceType,
  client: PublicApiClient,
) => {
  if (import.meta.server || session.sessionStartReported) return;
  session.sessionStartReported = true;

  const body: PublicAnalyticsEventBody = {
    eventId: uuidv7(),
    visitId: session.visitId,
    ...(session.visitorId !== undefined ? { visitorId: session.visitorId } : {}),
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.sessionStart,
    properties: {
      isReturningVisitor: session.isReturningVisitor,
      daysSinceLastVisit: session.daysSinceLastVisit,
      savedProgressChapterCount: countSavedProgressChapters(),
      entryPageType: resolveEntryPageType(window.location.pathname),
      referrerType: classifyReferrer(document.referrer, window.location.origin),
      isPwaStandalone: detectPwaStandalone(),
      deviceType,
    },
  };

  void client.analytics.record({ body }, { context: { keepalive: true } }).catch(() => {
    // pass
  });
};

const reportAnalyticsEvent = async (
  payload: AnalyticsEventPayload,
  client: PublicApiClient = usePublicApi(),
) => {
  if (import.meta.server) return;

  const session = ensureClientVisitSession();
  if (session && !session.sessionStartReported) {
    reportSessionStartIfNeeded(session, resolveDeviceType(useDevice().isMobile.value), client);
  }
  const body: PublicAnalyticsEventBody = {
    ...payload,
    eventId: uuidv7(),
    ...(session?.visitId !== undefined ? { visitId: session.visitId } : {}),
    ...(session?.visitorId !== undefined ? { visitorId: session.visitorId } : {}),
  };

  try {
    await client.analytics.record({ body }, { context: { keepalive: true } });
  } catch {
    // pass
  }
};

const markWorkDetailNavigation = (
  entrySource: AnalyticsDetailEntrySource,
  options?: { fromWorkId?: number; targetWorkId?: number },
) => {
  if (import.meta.server) return;
  pendingWorkDetailNav = {
    entrySource,
    ...(options?.fromWorkId !== undefined ? { fromWorkId: options.fromWorkId } : {}),
    ...(options?.targetWorkId !== undefined ? { targetWorkId: options.targetWorkId } : {}),
    timestamp: Date.now(),
  };
};

const consumeWorkDetailNavigation = (
  workId: number,
  now = Date.now(),
): { entrySource: AnalyticsDetailEntrySource; fromWorkId?: number } => {
  const current = pendingWorkDetailNav;
  pendingWorkDetailNav = null;
  if (
    !current ||
    now - current.timestamp > NAV_ATTRIBUTION_TTL_MS ||
    (current.targetWorkId !== undefined && current.targetWorkId !== workId)
  ) {
    return { entrySource: 'direct' };
  }
  return {
    entrySource: current.entrySource,
    ...(current.fromWorkId !== undefined ? { fromWorkId: current.fromWorkId } : {}),
  };
};

export const markChapterNavigation = (entryAction: AnalyticsChapterEntryAction) => {
  if (import.meta.server) return;
  pendingChapterEntry = {
    entryAction,
    timestamp: Date.now(),
  };
};

const consumeChapterNavigation = (now = Date.now()): AnalyticsChapterEntryAction => {
  const current = pendingChapterEntry;
  pendingChapterEntry = null;
  if (!current || now - current.timestamp > NAV_ATTRIBUTION_TTL_MS) {
    return 'direct';
  }
  return current.entryAction;
};

export const markReaderChapterExit = (
  exitReason: AnalyticsChapterExitReason,
  options?: {
    entryAction?: AnalyticsChapterEntryAction;
    returnToWorkId?: number;
  },
) => {
  if (import.meta.server) return;
  const now = Date.now();
  pendingChapterExit = { exitReason, timestamp: now };
  if (options?.entryAction) {
    pendingChapterEntry = { entryAction: options.entryAction, timestamp: now };
  }
  if (exitReason === 'back_detail') {
    pendingWorkDetailNav = {
      entrySource: 'reader_back',
      ...(options?.returnToWorkId !== undefined ? { targetWorkId: options.returnToWorkId } : {}),
      timestamp: now,
    };
  }
};

const consumePendingChapterExit = (now = Date.now()): AnalyticsChapterExitReason | null => {
  const current = pendingChapterExit;
  pendingChapterExit = null;
  if (!current || now - current.timestamp > NAV_ATTRIBUTION_TTL_MS) {
    return null;
  }
  return current.exitReason;
};

const consumeVisitLandingFlag = (): boolean => {
  const session = ensureClientVisitSession();
  if (!session || session.landingConsumed) return false;
  session.landingConsumed = true;
  return true;
};

const markVisitLandingConsumed = () => {
  const session = ensureClientVisitSession();
  if (session) session.landingConsumed = true;
};

export type ListViewAnalyticsInput = Omit<ListViewAnalyticsProperties, 'isLanding'>;

export const useListViewAnalytics = (getInput: () => ListViewAnalyticsInput | undefined) => {
  const route = useRoute();
  const publicApi = usePublicApi();

  onMounted(() => {
    let lastReportedKey = '';
    watch(
      () => [route.path, getInput()] as const,
      ([path, input]) => {
        if (!input) return;
        const signature = JSON.stringify([path, input]);
        if (signature === lastReportedKey) return;
        lastReportedKey = signature;

        void reportAnalyticsEvent(
          {
            kind: 'custom',
            eventCode: CUSTOM_ANALYTICS_EVENT_CODES.listView,
            properties: {
              ...input,
              isLanding: consumeVisitLandingFlag(),
            },
          },
          publicApi,
        );
      },
      { immediate: true, flush: 'post' },
    );
  });
};

export const trackWorkCardClick = (input: {
  workId: number;
  sourceSlot: AnalyticsSourceSlot;
  position: number;
  fromWorkId?: number;
  deviceType: AnalyticsDeviceType;
}) => {
  if (import.meta.server) return;
  markWorkDetailNavigation(input.sourceSlot, {
    fromWorkId: input.fromWorkId,
    targetWorkId: input.workId,
  });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workCardClick,
    workId: input.workId,
    properties: {
      sourceSlot: input.sourceSlot,
      position: Math.max(0, Math.floor(input.position)),
      ...(input.fromWorkId !== undefined ? { fromWorkId: input.fromWorkId } : {}),
      deviceType: input.deviceType,
    },
  });
};

export const markSearchSubmitIntent = (keyword: string) => {
  if (import.meta.server) return;
  const trimmed = keyword.trim();
  if (!trimmed || trimmed.length > 100) return;
  pendingSearchIntent = {
    keyword: trimmed,
    timestamp: Date.now(),
  };
  void trackUmami('search_submit', { keyword: trimmed });
};

const consumeSearchSubmitIntent = (keyword: string, now = Date.now()): boolean => {
  const current = pendingSearchIntent;
  if (!current) return false;
  if (now - current.timestamp > NAV_ATTRIBUTION_TTL_MS) {
    pendingSearchIntent = null;
    return false;
  }
  if (current.keyword.toLowerCase() !== keyword.trim().toLowerCase()) {
    return false;
  }
  pendingSearchIntent = null;
  return true;
};

export const trackSearchSubmit = (
  input: {
    keyword: string;
    trigger: AnalyticsSearchTrigger;
    tab: AnalyticsContentTypeFilter;
    resultCount: number;
    selectedWorkId?: number;
    skipUmami?: boolean;
  },
  client?: PublicApiClient,
) => {
  if (import.meta.server) return;
  const trimmed = input.keyword.trim();
  if (!trimmed || trimmed.length > 100) return;

  const visitId = getOrCreateVisitId();
  const shouldSend = searchSubmitGuard.shouldReport(visitId, trimmed, input.tab);
  if (!shouldSend && input.trigger !== 'suggest_select') return;

  if (!input.skipUmami) {
    void trackUmami('search_submit', { keyword: trimmed });
  }
  void reportAnalyticsEvent(
    {
      kind: 'custom',
      eventCode: CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit,
      properties: {
        keyword: trimmed,
        trigger: input.trigger,
        tab: input.tab,
        resultCount: Math.max(0, Math.floor(input.resultCount)),
        ...(input.selectedWorkId !== undefined ? { selectedWorkId: input.selectedWorkId } : {}),
      },
    },
    client,
  );
};

export interface SearchResultAnalyticsState {
  keyword: string;
  tab: AnalyticsContentTypeFilter;
  resultCount: number;
  ready: boolean;
}

export const useSearchResultAnalytics = (
  getState: () => SearchResultAnalyticsState | undefined,
) => {
  const publicApi = usePublicApi();
  let liveTimer: ReturnType<typeof setTimeout> | undefined;

  const clearLiveTimer = () => {
    if (liveTimer !== undefined) {
      clearTimeout(liveTimer);
      liveTimer = undefined;
    }
  };

  onMounted(() => {
    watch(
      () => {
        const state = getState();
        if (!state) return undefined;
        return [state.keyword.trim(), state.tab, state.resultCount, state.ready] as const;
      },
      (tuple) => {
        clearLiveTimer();
        if (!tuple) return;
        const [keyword, tab, resultCount, ready] = tuple;
        if (!ready || !keyword || keyword.length > 100) return;

        if (consumeSearchSubmitIntent(keyword)) {
          trackSearchSubmit(
            {
              keyword,
              trigger: 'submit',
              tab,
              resultCount,
              skipUmami: true,
            },
            publicApi,
          );
          return;
        }

        liveTimer = setTimeout(() => {
          liveTimer = undefined;
          trackSearchSubmit(
            {
              keyword,
              trigger: 'live',
              tab,
              resultCount,
            },
            publicApi,
          );
        }, LIVE_SEARCH_REPORT_DEBOUNCE_MS);
      },
      { immediate: true, flush: 'post' },
    );
  });

  onBeforeUnmount(clearLiveTimer);
};

export interface LoadedWorkDetailAnalytics {
  id: number;
  hasContinueProgress: boolean;
  publishedChapterCount: number;
  deviceType: AnalyticsDeviceType;
}

/** 详情加载成功且数据匹配当前路由时记录一次访问，刷新或重新进入会另记一次。 */
export const useWorkDetailAnalytics = (
  getLoadedDetail: () => LoadedWorkDetailAnalytics | undefined,
) => {
  const route = useRoute();
  const publicApi = usePublicApi();

  onMounted(() => {
    let reported = false;
    watch(
      [() => route.path, () => getLoadedDetail()?.id],
      ([path, id], previous) => {
        if (path !== previous[0]) reported = false;
        const detail = getLoadedDetail();
        if (reported || !detail || !id || id !== Number(route.params.id)) return;
        reported = true;
        markVisitLandingConsumed();

        const attribution = consumeWorkDetailNavigation(id);
        void reportAnalyticsEvent(
          {
            kind: 'detail',
            id,
            properties: {
              entrySource: attribution.entrySource,
              ...(attribution.fromWorkId !== undefined
                ? { fromWorkId: attribution.fromWorkId }
                : {}),
              hasContinueProgress: detail.hasContinueProgress,
              publishedChapterCount: Math.max(0, Math.floor(detail.publishedChapterCount)),
              deviceType: detail.deviceType,
            },
          },
          publicApi,
        );
      },
      { immediate: true, flush: 'post' },
    );
  });
};

export interface LoadedChapterAnalyticsContext {
  chapterId: number;
  workId: number;
  contentType: 'manga' | 'novel';
  chapterSortOrder: number;
  readerMode: AnalyticsReaderMode;
  deviceType: AnalyticsDeviceType;
  isResumed: boolean;
  initialProgressPct: number;
  initialAtEnd: boolean;
  totalUnits: number;
  initialViewedUnits: ReadonlyArray<number>;
  prevChapterId?: number;
  nextChapterId?: number;
}

/**
 * 章节加载成功后记录进入事件，并在阅读期间累计真实活跃时长与浏览单元，
 * 满足有效阅读门槛时上报完读，离开或切后台时幂等上报单条 chapter_exit。
 */
export const useChapterAnalytics = (
  getLoadedChapter: () => LoadedChapterAnalyticsContext | undefined,
) => {
  const route = useRoute();
  const router = useRouter();
  const publicApi = usePublicApi();
  // 同一标签页切章会重新创建页面组件，会话状态需要跨页面保留。
  const session = useState<ReadingSession | null>('analytics:reading-session', () => null);

  let attempt:
    | {
        chapterId: number;
        workId: number;
        contentType: 'manga' | 'novel';
        readingAttemptId: string;
        readingSessionId: string;
        prevChapterId?: number;
        nextChapterId?: number;
      }
    | undefined;
  let tracker: ReturnType<typeof createChapterAttemptTracker> | undefined;
  let stayTimer: ReturnType<typeof createSiteStayTimer> | undefined;
  let latestReaderMode: AnalyticsReaderMode = 'novel_scroll';
  let latestDeviceType: AnalyticsDeviceType = 'desktop';
  let cleanupListeners: (() => void) | undefined;

  const reportComplete = () => {
    if (!attempt || !tracker) return;
    const snap = tracker.getSnapshot();
    void reportAnalyticsEvent(
      {
        kind: 'chapter_complete',
        id: attempt.chapterId,
        readingAttemptId: attempt.readingAttemptId,
        readingSessionId: attempt.readingSessionId,
        properties: {
          readerMode: latestReaderMode,
          activeDurationMs: snap.activeDurationMs,
          viewedUnits: snap.viewedUnits,
          totalUnits: snap.totalUnits,
          deviceType: latestDeviceType,
        },
      },
      publicApi,
    );
  };

  const flushExit = (reason: AnalyticsChapterExitReason) => {
    if (!attempt || !tracker) return;
    stayTimer?.pause();
    const exitProperties = tracker.consumeExit(reason, latestReaderMode);
    if (!exitProperties) return;

    void reportAnalyticsEvent(
      {
        kind: 'chapter_exit',
        id: attempt.chapterId,
        readingAttemptId: attempt.readingAttemptId,
        readingSessionId: attempt.readingSessionId,
        properties: exitProperties,
      },
      publicApi,
    );
  };

  const resolveUnmountExitReason = (): AnalyticsChapterExitReason => {
    const explicit = consumePendingChapterExit();
    if (explicit) return explicit;
    if (!attempt) return 'page_hide';

    const nextPath = router.currentRoute.value.path;
    const prefix = `/${attempt.contentType}`;
    if (nextPath === `${prefix}/${attempt.workId}`) return 'back_detail';
    if (nextPath === prefix || nextPath === '/') return 'back_home';
    if (attempt.nextChapterId && nextPath === `${prefix}/chapter/${attempt.nextChapterId}`) {
      return 'next_chapter';
    }
    if (attempt.prevChapterId && nextPath === `${prefix}/chapter/${attempt.prevChapterId}`) {
      return 'prev_chapter';
    }
    if (nextPath.startsWith(`${prefix}/chapter/`)) return 'catalog_jump';
    return 'page_hide';
  };

  const startAttempt = () => {
    const chapter = getLoadedChapter();
    if (!chapter || chapter.chapterId !== Number(route.params.id)) return undefined;
    if (attempt) {
      attempt.prevChapterId = chapter.prevChapterId;
      attempt.nextChapterId = chapter.nextChapterId;
      latestReaderMode = chapter.readerMode;
      latestDeviceType = chapter.deviceType;
      return attempt;
    }

    markVisitLandingConsumed();
    const current = getReadingSession(session.value, chapter.workId);
    session.value = current;
    latestReaderMode = chapter.readerMode;
    latestDeviceType = chapter.deviceType;
    attempt = {
      chapterId: chapter.chapterId,
      workId: chapter.workId,
      contentType: chapter.contentType,
      readingAttemptId: uuidv7(),
      readingSessionId: current.id,
      prevChapterId: chapter.prevChapterId,
      nextChapterId: chapter.nextChapterId,
    };

    const activeTracker = createChapterAttemptTracker({
      totalUnits: chapter.totalUnits,
      initialAtEnd: chapter.initialAtEnd,
      initialProgressPct: chapter.initialProgressPct,
      initialViewedUnits: chapter.initialViewedUnits,
    });
    tracker = activeTracker;

    const activeTimer = createSiteStayTimer(
      (deltaMs) => {
        if (activeTracker.addActiveDuration(deltaMs)) {
          reportComplete();
        }
      },
      () => performance.now(),
    );
    stayTimer = activeTimer;

    let pageActive = true;
    const canTrack = () => pageActive && document.visibilityState === 'visible';

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushExit('page_hide');
      } else if (!canTrack()) {
        activeTimer.pause();
      }
    };
    const onPageHide = () => {
      pageActive = false;
      flushExit('page_hide');
    };
    const onPageShow = () => {
      pageActive = true;
    };
    const onActivity = (event: Event) => {
      if (event.isTrusted && canTrack()) {
        activeTimer.recordActivity();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, onActivity, { capture: true, passive: true });
    }
    const tickInterval = window.setInterval(() => activeTimer.checkpoint(), CHAPTER_STAY_TICK_MS);

    cleanupListeners = () => {
      window.clearInterval(tickInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, onActivity, true);
      }
    };

    const entryAction = consumeChapterNavigation();
    void reportAnalyticsEvent(
      {
        kind: 'chapter',
        id: attempt.chapterId,
        readingAttemptId: attempt.readingAttemptId,
        readingSessionId: attempt.readingSessionId,
        properties: {
          entryAction,
          readerMode: chapter.readerMode,
          isResumed: chapter.isResumed,
          initialProgressPct: chapter.initialProgressPct,
          chapterSortOrder: Math.max(0, Math.floor(chapter.chapterSortOrder)),
          deviceType: chapter.deviceType,
        },
      },
      publicApi,
    );
    return attempt;
  };

  onMounted(() => {
    watch(getLoadedChapter, startAttempt, { immediate: true, flush: 'post' });
  });

  onBeforeUnmount(() => {
    cleanupListeners?.();
    cleanupListeners = undefined;
    flushExit(resolveUnmountExitReason());
  });

  const recordProgress = (
    input: ChapterAttemptProgressInput & {
      readerMode?: AnalyticsReaderMode;
      deviceType?: AnalyticsDeviceType;
    },
  ) => {
    if (!import.meta.client) return;
    const current = startAttempt();
    if (!current || !tracker) return;
    if (input.readerMode) latestReaderMode = input.readerMode;
    if (input.deviceType) latestDeviceType = input.deviceType;
    if (session.value?.id === current.readingSessionId) {
      session.value.lastActivityAt = Date.now();
    }
    stayTimer?.checkpoint();
    if (tracker.recordProgress(input)) {
      reportComplete();
    }
  };

  return { recordProgress };
};

export const trackWorkShare = (
  workId: number,
  options?: {
    chapterId?: number;
    surface?: AnalyticsShareSurface;
    deviceType?: AnalyticsDeviceType;
  },
) => {
  const chapterId = options?.chapterId;
  void trackUmami('work_share_click', chapterId === undefined ? { workId } : { workId, chapterId });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
    workId,
    chapterId,
    properties: {
      workId,
      ...(chapterId !== undefined ? { chapterId } : {}),
      ...(options?.surface !== undefined ? { surface: options.surface } : {}),
      ...(options?.deviceType !== undefined ? { deviceType: options.deviceType } : {}),
    },
  });
};

/** 点击小说选段分享时记录作品和章节 ID 及界面上下文，绝不采集选段正文。 */
export const trackNovelQuoteShare = (
  workId: number,
  chapterId: number,
  options?: {
    surface?: AnalyticsShareSurface;
    deviceType?: AnalyticsDeviceType;
  },
) => {
  void trackUmami('novel_quote_share_click', { workId, chapterId });
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
    workId,
    chapterId,
    properties: {
      workId,
      chapterId,
      ...(options?.surface !== undefined ? { surface: options.surface } : {}),
      ...(options?.deviceType !== undefined ? { deviceType: options.deviceType } : {}),
    },
  });
};

export const trackShareComplete = (input: {
  workId: number;
  chapterId?: number;
  shareKind: AnalyticsShareKind;
  method: AnalyticsShareMethod;
  surface: AnalyticsShareSurface;
  deviceType: AnalyticsDeviceType;
}) => {
  if (import.meta.server) return;
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.shareComplete,
    workId: input.workId,
    chapterId: input.chapterId,
    properties: {
      shareKind: input.shareKind,
      method: input.method,
      surface: input.surface,
      deviceType: input.deviceType,
    },
  });
};

export const trackClassificationPromptAction = (input: {
  workId: number;
  chapterId: number;
  scene: ReaderClassificationScene;
  action: AnalyticsClassificationAction;
  compact: boolean;
}) => {
  if (import.meta.server) return;
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.classificationPromptAction,
    workId: input.workId,
    chapterId: input.chapterId,
    properties: {
      scene: input.scene,
      action: input.action,
      compact: input.compact,
    },
  });
};

export const trackReaderSettingChange = (properties: ReaderSettingChangeProperties) => {
  if (import.meta.server) return;
  void reportAnalyticsEvent({
    kind: 'custom',
    eventCode: CUSTOM_ANALYTICS_EVENT_CODES.readerSettingChange,
    properties,
  });
};

export const trackFooterEmailCopy = () => {
  void trackUmami('footer_email_copy');
};

/** 一次访问会话共用同一 visitId，首屏或闲置超 30 分钟重建会话时自动上报 session_start。 */
export const useSiteStayAnalytics = () => {
  const publicApi = usePublicApi();
  const router = useRouter();
  const { isMobile } = useDevice();
  let cleanup: (() => void) | undefined;

  onMounted(() => {
    const initialSession = ensureClientVisitSession();
    if (initialSession) {
      reportSessionStartIfNeeded(initialSession, resolveDeviceType(isMobile.value), publicApi);
    }

    const removeAfterEach = router.afterEach((to, from) => {
      if (to.path !== from.path) {
        markVisitLandingConsumed();
      }
      const session = ensureClientVisitSession();
      if (session) {
        reportSessionStartIfNeeded(session, resolveDeviceType(isMobile.value), publicApi);
      }
    });

    const timer = createSiteStayTimer(
      (durationMs) => {
        const session = ensureClientVisitSession();
        if (!session) return;
        reportSessionStartIfNeeded(session, resolveDeviceType(isMobile.value), publicApi);
        void reportAnalyticsEvent(
          {
            kind: 'custom',
            eventCode: CUSTOM_ANALYTICS_EVENT_CODES.siteStay,
            properties: { siteVisitId: session.visitId, durationMs },
          },
          publicApi,
        );
      },
      () => performance.now(),
    );
    let pageActive = true;

    const canTrack = () => pageActive && document.visibilityState === 'visible';

    const syncVisibility = () => {
      if (!canTrack()) timer.pause();
    };

    const onActivity = (event: Event) => {
      if (event.isTrusted && canTrack()) {
        const session = ensureClientVisitSession();
        if (session) {
          reportSessionStartIfNeeded(session, resolveDeviceType(isMobile.value), publicApi);
        }
        timer.recordActivity();
      }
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
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { capture: true, passive: true });
    }
    // 长时间阅读也会定期保存，避免只依赖离开页面时的请求。
    const interval = window.setInterval(() => timer.checkpoint(), 30_000);
    syncVisibility();

    cleanup = () => {
      removeAfterEach();
      timer.pause();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity, true);
      }
    };
  });

  onBeforeUnmount(() => cleanup?.());
};
