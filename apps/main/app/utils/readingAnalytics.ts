import { uuidv7 } from 'uuidv7';

import type {
  AnalyticsChapterExitReason,
  AnalyticsReaderMode,
  ChapterExitAnalyticsProperties,
} from '@moelian/contracts/public';

export interface ReadingSession {
  id: string;
  workId: number;
  lastActivityAt: number;
}

const idleTimeoutMs = 30 * 60 * 1000;
const MIN_EFFECTIVE_READING_DURATION_MS = 3_000;

export const getReadingSession = (
  previous: ReadingSession | null,
  workId: number,
  now = Date.now(),
): ReadingSession => {
  const canContinue = previous?.workId === workId && now - previous.lastActivityAt < idleTimeoutMs;
  return {
    id: canContinue ? previous.id : uuidv7(),
    workId,
    lastActivityAt: now,
  };
};

/** 双页模式传入画面的起始页，下一个页码也属于当前画面。 */
export const isMangaChapterEnd = (pageIndex: number, totalPages: number, doublePage: boolean) =>
  totalPages > 0 && pageIndex + (doublePage ? 1 : 0) >= totalPages - 1;

const clampProgressPct = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
};

export const computeMangaProgressPct = (
  pageIndex: number,
  totalPages: number,
  doublePage: boolean,
): number => {
  if (totalPages <= 0) return 0;
  const coveredEndIndex = Math.min(
    totalPages - 1,
    Math.max(0, Math.floor(pageIndex)) + (doublePage ? 1 : 0),
  );
  return clampProgressPct(((coveredEndIndex + 1) / totalPages) * 100);
};

export const resolveMangaViewedPages = (
  pageIndex: number,
  totalPages: number,
  doublePage: boolean,
): Array<number> => {
  if (totalPages <= 0) return [];
  const first = Math.min(totalPages - 1, Math.max(0, Math.floor(pageIndex)));
  if (doublePage && first + 1 < totalPages) {
    return [first, first + 1];
  }
  return [first];
};

export interface ChapterAttemptTrackerInit {
  totalUnits: number;
  initialAtEnd: boolean;
  initialProgressPct: number;
  initialViewedUnits?: ReadonlyArray<number>;
}

export interface ChapterAttemptProgressInput {
  atEnd: boolean;
  progressPct: number;
  viewedUnits?: ReadonlyArray<number>;
  totalUnits?: number;
}

export interface ChapterAttemptSnapshot {
  activeDurationMs: number;
  viewedUnits: number;
  totalUnits: number;
  maxProgressPct: number;
  exitProgressPct: number;
  completed: boolean;
}

/**
 * 统一追踪单次章节阅读尝试的去重浏览单元、活跃时长、完读门槛与幂等退出载荷。
 * 历史进度恢复即处于末尾时，须离开末尾再返回或累计活跃停留满 3 秒才判定完读。
 */
export const createChapterAttemptTracker = (init: ChapterAttemptTrackerInit) => {
  let totalUnits = Math.max(0, Math.floor(init.totalUnits));
  const viewedUnitSet = new Set<number>();
  let currentAtEnd = init.initialAtEnd;
  let seenNonEnd = !init.initialAtEnd;
  let progressTransitions = 0;
  let exitProgressPct = clampProgressPct(init.initialProgressPct);
  let maxProgressPct = exitProgressPct;
  let activeDurationMs = 0;
  let completed = false;
  let exited = false;

  const addUnits = (units: ReadonlyArray<number> | undefined): boolean => {
    if (!units) return false;
    let added = false;
    for (const raw of units) {
      const unit = Math.floor(raw);
      if (unit >= 0 && (totalUnits === 0 || unit < totalUnits) && !viewedUnitSet.has(unit)) {
        viewedUnitSet.add(unit);
        added = true;
      }
    }
    return added;
  };

  addUnits(init.initialViewedUnits);

  const tryComplete = (): boolean => {
    if (completed || !currentAtEnd) return false;
    const hasProgressedToEnd = seenNonEnd && progressTransitions >= 1;
    if (!hasProgressedToEnd && activeDurationMs < MIN_EFFECTIVE_READING_DURATION_MS) {
      return false;
    }
    completed = true;
    maxProgressPct = 100;
    exitProgressPct = 100;
    return true;
  };

  const getSnapshot = (): ChapterAttemptSnapshot => ({
    activeDurationMs,
    viewedUnits: viewedUnitSet.size,
    totalUnits,
    maxProgressPct,
    exitProgressPct,
    completed,
  });

  return {
    addActiveDuration(deltaMs: number): boolean {
      if (Number.isFinite(deltaMs) && deltaMs > 0) {
        activeDurationMs += Math.floor(deltaMs);
      }
      return tryComplete();
    },

    recordProgress(input: ChapterAttemptProgressInput): boolean {
      if (input.totalUnits !== undefined) {
        totalUnits = Math.max(0, Math.floor(input.totalUnits));
      }
      const addedUnit = addUnits(input.viewedUnits);
      const atEndChanged = input.atEnd !== currentAtEnd;
      if (!input.atEnd) {
        seenNonEnd = true;
      }
      if (addedUnit || atEndChanged) {
        progressTransitions += 1;
      }
      currentAtEnd = input.atEnd;
      exitProgressPct = input.atEnd ? 100 : clampProgressPct(input.progressPct);
      maxProgressPct = Math.max(maxProgressPct, exitProgressPct);
      return tryComplete();
    },

    getSnapshot,

    consumeExit(
      exitReason: AnalyticsChapterExitReason,
      readerMode: AnalyticsReaderMode,
    ): ChapterExitAnalyticsProperties | null {
      if (exited) return null;
      exited = true;
      return {
        readerMode,
        maxProgressPct,
        exitProgressPct,
        viewedUnits: viewedUnitSet.size,
        totalUnits,
        activeDurationMs,
        completed,
        exitReason,
      };
    },
  };
};

export interface SearchSubmitGuard {
  shouldReport: (
    visitId: string | undefined,
    keyword: string,
    tab: string,
    now?: number,
  ) => boolean;
}

const SEARCH_REPEAT_WINDOW_MS = 30_000;

export const createSearchSubmitGuard = (windowMs = SEARCH_REPEAT_WINDOW_MS): SearchSubmitGuard => {
  const recent = new Map<string, number>();

  return {
    shouldReport(visitId, keyword, tab, now = Date.now()): boolean {
      const normalized = keyword.trim().toLowerCase();
      if (!normalized) return false;
      for (const [key, recordedAt] of recent) {
        if (now - recordedAt >= windowMs) {
          recent.delete(key);
        }
      }
      const cacheKey = `${visitId ?? 'anon'}:${tab}:${normalized}`;
      const previousAt = recent.get(cacheKey);
      if (previousAt !== undefined && now - previousAt < windowMs) {
        return false;
      }
      recent.set(cacheKey, now);
      return true;
    },
  };
};
