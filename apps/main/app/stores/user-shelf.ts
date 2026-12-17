import type {
  UserHistoryItem,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfSort,
  UserUpsertHistoryBody,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { ShelfContentFilter } from '~/lib/shelf/format';

const HISTORY_SYNC_DEBOUNCE_MS = 1500;
const PAGE_LIMIT = 20;

interface PendingHistoryEntry {
  body: UserUpsertHistoryBody;
  onSynced?: (summary: UserReadingProgressSummary) => void;
}

interface QueuedHistoryWrite {
  body: UserUpsertHistoryBody;
  writeEpoch: number;
  waiters: Array<(summary: UserReadingProgressSummary | null) => void>;
}

const pickLatestProgress = (
  ...candidates: Array<UserReadingProgressSummary | null | undefined>
): UserReadingProgressSummary | null => {
  let latest: UserReadingProgressSummary | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = Date.parse(candidate.lastReadAt);
    const score = Number.isFinite(ms) ? ms : 0;
    if (!latest || score > latestMs) {
      latest = candidate;
      latestMs = score;
    }
  }
  return latest;
};

export const useUserShelfStore = defineStore('user-shelf', () => {
  const shelfItems = ref<Array<UserShelfItem>>([]);
  const shelfTotal = ref(0);
  const shelfPage = ref(1);
  const shelfLoading = ref(false);
  const shelfError = ref('');
  const shelfFilter = ref<ShelfContentFilter>('all');
  const shelfSort = ref<UserShelfSort>('SAVED_AT');

  const historyItems = ref<Array<UserHistoryItem>>([]);
  const historyTotal = ref(0);
  const historyPage = ref(1);
  const historyLoading = ref(false);
  const historyError = ref('');
  const historyFilter = ref<ShelfContentFilter>('all');

  const workStates = ref<Record<number, UserWorkShelfState>>({});
  const togglingWorkIds = ref<Record<number, boolean>>({});
  const mutating = ref(false);

  let sessionEpoch = 0;
  let shelfEpoch = 0;
  let historyEpoch = 0;
  const shelfStatusEpochs = new Map<number, number>();
  const historyWriteEpochs = new Map<number, number>();
  const historyAppliedEpochs = new Map<number, number>();
  const inFlightHistoryWrites = new Set<number>();
  const inFlightHistoryPromises = new Map<number, Promise<unknown>>();
  const queuedHistoryWrites = new Map<number, QueuedHistoryWrite>();
  const pendingHistoryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const pendingHistoryPayloads = new Map<number, PendingHistoryEntry>();

  const shelfPageCount = computed(() => Math.max(1, Math.ceil(shelfTotal.value / PAGE_LIMIT)));
  const historyPageCount = computed(() => Math.max(1, Math.ceil(historyTotal.value / PAGE_LIMIT)));

  const bumpShelfStatusEpoch = (workId: number): number => {
    const next = (shelfStatusEpochs.get(workId) ?? 0) + 1;
    shelfStatusEpochs.set(workId, next);
    return next;
  };

  const bumpHistoryWriteEpoch = (workId: number): number => {
    const next = (historyWriteEpochs.get(workId) ?? 0) + 1;
    historyWriteEpochs.set(workId, next);
    return next;
  };

  const bumpHistoryAppliedEpoch = (workId: number): number => {
    const next = (historyAppliedEpochs.get(workId) ?? 0) + 1;
    historyAppliedEpochs.set(workId, next);
    return next;
  };

  const dropQueuedHistoryWrite = (workId: number) => {
    const queued = queuedHistoryWrites.get(workId);
    if (!queued) return;
    queuedHistoryWrites.delete(workId);
    for (const resolve of queued.waiters) {
      resolve(null);
    }
  };

  const cancelPendingHistorySync = (workId: number) => {
    const timer = pendingHistoryTimers.get(workId);
    if (timer) {
      clearTimeout(timer);
      pendingHistoryTimers.delete(workId);
    }
    pendingHistoryPayloads.delete(workId);
  };

  const clearPendingSyncs = () => {
    for (const timer of pendingHistoryTimers.values()) {
      clearTimeout(timer);
    }
    pendingHistoryTimers.clear();
    pendingHistoryPayloads.clear();
    for (const workId of queuedHistoryWrites.keys()) {
      dropQueuedHistoryWrite(workId);
    }
  };

  const applyHistorySummaryToCache = (workId: number, summary: UserReadingProgressSummary) => {
    bumpHistoryAppliedEpoch(workId);
    const prev = workStates.value[workId];
    const shelfMatch = shelfItems.value.find((item) => item.work.id === workId);
    if (prev) {
      workStates.value[workId] = {
        ...prev,
        readingProgress: summary,
      };
    } else if (shelfMatch) {
      workStates.value[workId] = {
        workId,
        inShelf: true,
        savedAt: shelfMatch.savedAt,
        readingProgress: summary,
      };
    }
    if (shelfMatch) {
      shelfMatch.readingProgress = summary;
      shelfMatch.hasNewChapter =
        shelfMatch.work.lastChapterPublishedAt !== null &&
        Date.parse(shelfMatch.work.lastChapterPublishedAt) > Date.parse(summary.lastReadAt);
    }
    const historyMatch = historyItems.value.find((item) => item.work.id === workId);
    if (historyMatch) {
      historyMatch.readingProgress = summary;
    }
  };

  const resetState = () => {
    sessionEpoch += 1;
    shelfEpoch += 1;
    historyEpoch += 1;
    shelfStatusEpochs.clear();
    historyWriteEpochs.clear();
    historyAppliedEpochs.clear();
    inFlightHistoryWrites.clear();
    inFlightHistoryPromises.clear();
    clearPendingSyncs();
    shelfItems.value = [];
    shelfTotal.value = 0;
    shelfPage.value = 1;
    shelfLoading.value = false;
    shelfError.value = '';
    shelfFilter.value = 'all';
    shelfSort.value = 'SAVED_AT';
    historyItems.value = [];
    historyTotal.value = 0;
    historyPage.value = 1;
    historyLoading.value = false;
    historyError.value = '';
    historyFilter.value = 'all';
    workStates.value = {};
    togglingWorkIds.value = {};
  };

  const fetchShelf = async (page = 1) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) {
      shelfItems.value = [];
      shelfTotal.value = 0;
      shelfPage.value = 1;
      return;
    }

    const targetPage = Math.max(1, Math.floor(page));
    const requestEpoch = ++shelfEpoch;
    const startedShelfEpochs = new Map(shelfStatusEpochs);
    const startedWriteEpochs = new Map(historyWriteEpochs);
    const startedAppliedEpochs = new Map(historyAppliedEpochs);
    shelfError.value = '';
    shelfLoading.value = true;

    try {
      const contentType = shelfFilter.value === 'all' ? undefined : shelfFilter.value;
      const result = await useUserApi().shelf.list({
        query: {
          page: targetPage,
          limit: PAGE_LIMIT,
          contentType,
          sort: shelfSort.value,
        },
      });
      if (requestEpoch !== shelfEpoch) return;
      if (targetPage > 1 && result.items.length === 0 && result.total > 0) {
        const clampedPage = Math.max(1, Math.ceil(result.total / PAGE_LIMIT));
        if (clampedPage < targetPage) {
          await fetchShelf(clampedPage);
          return;
        }
      }
      shelfItems.value = result.items;
      shelfTotal.value = result.total;
      shelfPage.value = targetPage;
      for (const item of result.items) {
        const workId = item.work.id;
        const prev = workStates.value[workId];
        if (!prev) continue;
        const shelfFresh =
          (shelfStatusEpochs.get(workId) ?? 0) === (startedShelfEpochs.get(workId) ?? 0);
        const progressFresh =
          (historyWriteEpochs.get(workId) ?? 0) === (startedWriteEpochs.get(workId) ?? 0) &&
          (historyAppliedEpochs.get(workId) ?? 0) === (startedAppliedEpochs.get(workId) ?? 0);
        if (!shelfFresh && !progressFresh) continue;
        workStates.value[workId] = {
          workId,
          inShelf: shelfFresh ? true : prev.inShelf,
          savedAt: shelfFresh ? item.savedAt : prev.savedAt,
          readingProgress: progressFresh ? item.readingProgress : prev.readingProgress,
        };
        if (progressFresh && item.readingProgress === null) {
          historyItems.value = historyItems.value.filter((entry) => entry.work.id !== workId);
        }
      }
    } catch (error: unknown) {
      if (requestEpoch !== shelfEpoch) return;
      shelfError.value = resolveOrpcErrorMessage(error, '书架加载失败，请重试');
    } finally {
      if (requestEpoch === shelfEpoch) {
        shelfLoading.value = false;
      }
    }
  };

  const fetchHistory = async (page = 1) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) {
      historyItems.value = [];
      historyTotal.value = 0;
      historyPage.value = 1;
      return;
    }

    const targetPage = Math.max(1, Math.floor(page));
    const requestEpoch = ++historyEpoch;
    const startedWriteEpochs = new Map(historyWriteEpochs);
    const startedAppliedEpochs = new Map(historyAppliedEpochs);
    historyError.value = '';
    historyLoading.value = true;

    try {
      const contentType = historyFilter.value === 'all' ? undefined : historyFilter.value;
      const result = await useUserApi().history.list({
        query: {
          page: targetPage,
          limit: PAGE_LIMIT,
          contentType,
        },
      });
      if (requestEpoch !== historyEpoch) return;
      if (targetPage > 1 && result.items.length === 0 && result.total > 0) {
        const clampedPage = Math.max(1, Math.ceil(result.total / PAGE_LIMIT));
        if (clampedPage < targetPage) {
          await fetchHistory(clampedPage);
          return;
        }
      }
      historyItems.value = result.items;
      historyTotal.value = result.total;
      historyPage.value = targetPage;
      for (const item of result.items) {
        const workId = item.work.id;
        const prev = workStates.value[workId];
        if (
          prev &&
          (historyWriteEpochs.get(workId) ?? 0) === (startedWriteEpochs.get(workId) ?? 0) &&
          (historyAppliedEpochs.get(workId) ?? 0) === (startedAppliedEpochs.get(workId) ?? 0)
        ) {
          workStates.value[workId] = {
            ...prev,
            readingProgress: item.readingProgress,
          };
        }
      }
    } catch (error: unknown) {
      if (requestEpoch !== historyEpoch) return;
      historyError.value = resolveOrpcErrorMessage(error, '阅读历史加载失败，请重试');
    } finally {
      if (requestEpoch === historyEpoch) {
        historyLoading.value = false;
      }
    }
  };

  const getCachedProgress = (workId: number): UserReadingProgressSummary | null => {
    const state = workStates.value[workId];
    const historyMatch = historyItems.value.find((item) => item.work.id === workId);
    const shelfMatch = shelfItems.value.find((item) => item.work.id === workId);
    return pickLatestProgress(
      state?.readingProgress,
      historyMatch?.readingProgress,
      shelfMatch?.readingProgress,
    );
  };

  const fetchWorkState = async (workId: number): Promise<UserWorkShelfState | null> => {
    if (import.meta.server) return null;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    const requestSessionEpoch = sessionEpoch;
    const requestShelfEpoch = bumpShelfStatusEpoch(workId);
    // 若同作品有刚触发的离页写入尚未落库，先等待写入完成再查询，避免服务端旧数据覆盖刚保存的进度。
    const pendingWrite = inFlightHistoryPromises.get(workId);
    if (pendingWrite) {
      await pendingWrite;
      if (requestSessionEpoch !== sessionEpoch) return null;
    }
    const startedHistoryWriteEpoch = historyWriteEpochs.get(workId) ?? 0;
    const startedHistoryAppliedEpoch = historyAppliedEpochs.get(workId) ?? 0;
    try {
      const state = await useUserApi().shelf.getWorkState({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) {
        return null;
      }
      const shelfFresh = shelfStatusEpochs.get(workId) === requestShelfEpoch;
      const progressFresh =
        (historyWriteEpochs.get(workId) ?? 0) === startedHistoryWriteEpoch &&
        (historyAppliedEpochs.get(workId) ?? 0) === startedHistoryAppliedEpoch;
      if (!shelfFresh && !progressFresh) {
        return null;
      }
      // 收藏态与阅读进度按独立代次合并：加载期间点击加入/移出书架不会丢弃刚返回的云端阅读进度。
      const prev = workStates.value[workId];
      const merged: UserWorkShelfState = {
        workId,
        inShelf: shelfFresh ? state.inShelf : (prev?.inShelf ?? state.inShelf),
        savedAt: shelfFresh ? state.savedAt : (prev?.savedAt ?? state.savedAt),
        readingProgress: progressFresh
          ? state.readingProgress
          : (prev?.readingProgress ?? state.readingProgress),
      };
      workStates.value[workId] = merged;
      if (progressFresh) {
        const shelfMatch = shelfItems.value.find((item) => item.work.id === workId);
        if (shelfMatch) {
          shelfMatch.readingProgress = state.readingProgress;
          shelfMatch.hasNewChapter =
            state.readingProgress !== null &&
            shelfMatch.work.lastChapterPublishedAt !== null &&
            Date.parse(shelfMatch.work.lastChapterPublishedAt) >
              Date.parse(state.readingProgress.lastReadAt);
        }
        if (state.readingProgress === null) {
          historyItems.value = historyItems.value.filter((item) => item.work.id !== workId);
        } else {
          const historyMatch = historyItems.value.find((item) => item.work.id === workId);
          if (historyMatch) {
            historyMatch.readingProgress = state.readingProgress;
          }
        }
      }
      return merged;
    } catch {
      return null;
    }
  };

  const addToShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    const requestSessionEpoch = sessionEpoch;
    bumpShelfStatusEpoch(workId);
    try {
      const result = await useUserApi().shelf.add({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpShelfStatusEpoch(workId);
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: true,
        savedAt: result.savedAt,
        readingProgress: prev?.readingProgress ?? getCachedProgress(workId),
      };
      return true;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        togglingWorkIds.value[workId] = false;
      }
    }
  };

  const removeFromShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    const requestSessionEpoch = sessionEpoch;
    bumpShelfStatusEpoch(workId);
    try {
      await useUserApi().shelf.remove({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpShelfStatusEpoch(workId);
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: false,
        savedAt: null,
        readingProgress: prev?.readingProgress ?? getCachedProgress(workId),
      };
      const before = shelfItems.value.length;
      shelfItems.value = shelfItems.value.filter((item) => item.work.id !== workId);
      if (shelfItems.value.length < before) {
        shelfTotal.value = Math.max(0, shelfTotal.value - 1);
      }
      return false;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        togglingWorkIds.value[workId] = false;
      }
    }
  };

  const toggleShelf = async (workId: number): Promise<boolean> => {
    if (togglingWorkIds.value[workId]) {
      return workStates.value[workId]?.inShelf ?? false;
    }
    const isSaved = workStates.value[workId]?.inShelf ?? false;
    return isSaved ? removeFromShelf(workId) : addToShelf(workId);
  };

  const batchRemoveShelf = async (workIds: Array<number>): Promise<number> => {
    if (workIds.length === 0) return 0;
    mutating.value = true;
    const requestSessionEpoch = sessionEpoch;
    try {
      const { removedCount } = await useUserApi().shelf.batchRemove({ body: { workIds } });
      if (requestSessionEpoch !== sessionEpoch) return removedCount;
      const removedSet = new Set(workIds);
      for (const id of removedSet) {
        bumpShelfStatusEpoch(id);
        const prev = workStates.value[id];
        if (prev) {
          workStates.value[id] = { ...prev, inShelf: false, savedAt: null };
        }
      }
      const nextTotal = Math.max(0, shelfTotal.value - removedCount);
      const nextPage = Math.min(shelfPage.value, Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)));
      await fetchShelf(nextPage);
      return removedCount;
    } finally {
      mutating.value = false;
    }
  };

  const sendHistoryUpsert = async (
    workId: number,
    body: UserUpsertHistoryBody,
    requestSessionEpoch: number,
    writeEpoch: number,
    keepalive: boolean,
  ): Promise<UserReadingProgressSummary | null> => {
    try {
      const api = useUserApi();
      const summary = keepalive
        ? await api.history.upsert({ params: { workId }, body }, { context: { keepalive: true } })
        : await api.history.upsert({ params: { workId }, body });
      if (requestSessionEpoch !== sessionEpoch || historyWriteEpochs.get(workId) !== writeEpoch) {
        return null;
      }
      applyHistorySummaryToCache(workId, summary);
      return summary;
    } catch {
      return null;
    }
  };

  const drainQueuedHistoryWrites = async (
    workId: number,
    requestSessionEpoch: number,
  ): Promise<void> => {
    try {
      if (requestSessionEpoch !== sessionEpoch) return;
      const next = queuedHistoryWrites.get(workId);
      if (!next) return;
      queuedHistoryWrites.delete(workId);
      const queuedResult = await sendHistoryUpsert(
        workId,
        next.body,
        requestSessionEpoch,
        next.writeEpoch,
        false,
      );
      for (const resolve of next.waiters) {
        resolve(queuedResult);
      }
      if (requestSessionEpoch === sessionEpoch && queuedHistoryWrites.has(workId)) {
        await drainQueuedHistoryWrites(workId, requestSessionEpoch);
        return;
      }
    } finally {
      if (requestSessionEpoch === sessionEpoch && !queuedHistoryWrites.has(workId)) {
        inFlightHistoryWrites.delete(workId);
        inFlightHistoryPromises.delete(workId);
      }
      if (requestSessionEpoch !== sessionEpoch) {
        dropQueuedHistoryWrite(workId);
      }
    }
  };

  const upsertHistory = async (
    workId: number,
    body: UserUpsertHistoryBody,
    options?: { keepalive?: boolean },
  ): Promise<UserReadingProgressSummary | null> => {
    if (import.meta.server) return null;
    cancelPendingHistorySync(workId);
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    const requestSessionEpoch = sessionEpoch;

    // 离页 keepalive 需立即发出且不等待在途队列；递增写入代次让早先响应不再回退缓存。
    if (options?.keepalive) {
      dropQueuedHistoryWrite(workId);
      const writeEpoch = bumpHistoryWriteEpoch(workId);
      return sendHistoryUpsert(workId, body, requestSessionEpoch, writeEpoch, true);
    }

    const writeEpoch = bumpHistoryWriteEpoch(workId);
    if (inFlightHistoryWrites.has(workId)) {
      return new Promise<UserReadingProgressSummary | null>((resolve) => {
        const existing = queuedHistoryWrites.get(workId);
        if (existing) {
          existing.body = body;
          existing.writeEpoch = writeEpoch;
          existing.waiters.push(resolve);
          return;
        }
        queuedHistoryWrites.set(workId, {
          body,
          writeEpoch,
          waiters: [resolve],
        });
      });
    }

    inFlightHistoryWrites.add(workId);
    let releaseTrackedWrite!: () => void;
    const trackedWrite = new Promise<void>((resolve) => {
      releaseTrackedWrite = resolve;
    });
    inFlightHistoryPromises.set(workId, trackedWrite);

    let handedOffToDrain = false;
    try {
      const firstResult = await sendHistoryUpsert(
        workId,
        body,
        requestSessionEpoch,
        writeEpoch,
        false,
      );
      if (requestSessionEpoch === sessionEpoch && queuedHistoryWrites.has(workId)) {
        handedOffToDrain = true;
        void drainQueuedHistoryWrites(workId, requestSessionEpoch).finally(releaseTrackedWrite);
      }
      return firstResult;
    } finally {
      if (!handedOffToDrain) {
        if (requestSessionEpoch === sessionEpoch) {
          inFlightHistoryWrites.delete(workId);
          if (inFlightHistoryPromises.get(workId) === trackedWrite) {
            inFlightHistoryPromises.delete(workId);
          }
        }
        dropQueuedHistoryWrite(workId);
        releaseTrackedWrite();
      }
    }
  };

  const runPendingEntry = async (workId: number, entry: PendingHistoryEntry) => {
    const summary = await upsertHistory(workId, entry.body);
    if (summary) entry.onSynced?.(summary);
  };

  const scheduleHistorySync = (
    workId: number,
    body: UserUpsertHistoryBody,
    options?: { onSynced?: (summary: UserReadingProgressSummary) => void },
  ) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return;
    pendingHistoryPayloads.set(workId, { body, onSynced: options?.onSynced });
    const existingTimer = pendingHistoryTimers.get(workId);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      pendingHistoryTimers.delete(workId);
      const entry = pendingHistoryPayloads.get(workId);
      pendingHistoryPayloads.delete(workId);
      if (entry) {
        void runPendingEntry(workId, entry);
      }
    }, HISTORY_SYNC_DEBOUNCE_MS);
    pendingHistoryTimers.set(workId, timer);
  };

  const flushHistorySync = (workId?: number) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return;
    const targetIds = workId !== undefined ? [workId] : [...pendingHistoryPayloads.keys()];
    for (const id of targetIds) {
      const entry = pendingHistoryPayloads.get(id);
      cancelPendingHistorySync(id);
      if (entry) {
        void runPendingEntry(id, entry);
      }
    }
  };

  const batchRemoveHistory = async (workIds: Array<number>): Promise<number> => {
    if (workIds.length === 0) return 0;
    mutating.value = true;
    const requestSessionEpoch = sessionEpoch;
    try {
      const { removedCount } = await useUserApi().history.batchRemove({ body: { workIds } });
      if (requestSessionEpoch !== sessionEpoch) return removedCount;
      const removedSet = new Set(workIds);
      historyItems.value = historyItems.value.filter((item) => !removedSet.has(item.work.id));
      for (const item of shelfItems.value) {
        if (removedSet.has(item.work.id)) {
          item.readingProgress = null;
          item.hasNewChapter = false;
        }
      }
      for (const id of removedSet) {
        cancelPendingHistorySync(id);
        dropQueuedHistoryWrite(id);
        bumpHistoryWriteEpoch(id);
        const prev = workStates.value[id];
        if (prev) {
          workStates.value[id] = { ...prev, readingProgress: null };
        }
      }
      const nextTotal = Math.max(0, historyTotal.value - removedCount);
      const nextPage = Math.min(historyPage.value, Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)));
      await fetchHistory(nextPage);
      return removedCount;
    } finally {
      mutating.value = false;
    }
  };

  onScopeDispose(() => {
    clearPendingSyncs();
  });

  return {
    shelfItems,
    shelfTotal,
    shelfPage,
    shelfPageCount,
    shelfLoading,
    shelfError,
    shelfFilter,
    shelfSort,
    historyItems,
    historyTotal,
    historyPage,
    historyPageCount,
    historyLoading,
    historyError,
    historyFilter,
    workStates,
    togglingWorkIds,
    mutating,
    resetState,
    getCachedProgress,
    fetchShelf,
    fetchHistory,
    fetchWorkState,
    addToShelf,
    removeFromShelf,
    toggleShelf,
    batchRemoveShelf,
    upsertHistory,
    scheduleHistorySync,
    flushHistorySync,
    batchRemoveHistory,
  };
});
