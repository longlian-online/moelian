import {
  computeHasNewChapter,
  USER_SHELF_PAGE_LIMIT,
  UserShelfSort,
} from '@moelian/contracts/user';
import type {
  UserHistoryItem,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfWork,
  UserUpsertHistoryBody,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { ShelfContentFilter } from '~/lib/shelf/format';
import { createProgressTransport } from '~/lib/shelf/progress-transport';

interface ShelfPageEntry {
  work: UserShelfWork;
  savedAt: string;
}

interface PagedFetchOptions<TItem> {
  pageRef: Ref<number>;
  totalRef: Ref<number>;
  loadingRef: Ref<boolean>;
  loadedRef: Ref<boolean>;
  errorRef: Ref<string>;
  fallbackError: string;
  bumpEpoch: () => number;
  getEpoch: () => number;
  clearItems: () => void;
  request: (page: number) => Promise<{ items: Array<TItem>; total: number }>;
  applyItems: (items: Array<TItem>) => void;
}

const handleApiError = (error: unknown) => {
  useUserAuthStore().invalidateSessionOnUnauthorized(error);
};

export const useUserShelfStore = defineStore('user-shelf', () => {
  // 规范化实体真源：对应数据库 UserShelfItem 与 UserReadingHistory 两张解耦表。
  const shelfSavedAtByWorkId = ref<Record<number, string | null>>({});
  const progressByWorkId = ref<Record<number, UserReadingProgressSummary | null>>({});

  const shelfPageEntries = shallowRef<Array<ShelfPageEntry>>([]);
  const shelfTotal = ref(0);
  const shelfPage = ref(1);
  const shelfLoading = ref(false);
  const shelfLoaded = ref(false);
  const shelfError = ref('');
  const shelfFilter = ref<ShelfContentFilter>('all');
  const shelfSort = ref<UserShelfSort>(UserShelfSort.SAVED_AT);

  const historyPageWorks = shallowRef<Array<UserShelfWork>>([]);
  const historyTotal = ref(0);
  const historyPage = ref(1);
  const historyLoading = ref(false);
  const historyLoaded = ref(false);
  const historyError = ref('');
  const historyFilter = ref<ShelfContentFilter>('all');

  const togglingWorkIds = ref<Record<number, boolean>>({});
  const mutating = ref(false);

  let sessionEpoch = 0;
  let shelfEpoch = 0;
  let historyEpoch = 0;
  const shelfEpochs = new Map<number, number>();
  const progressEpochs = new Map<number, number>();

  const bumpShelfEpoch = (workId: number): number => {
    const next = (shelfEpochs.get(workId) ?? 0) + 1;
    shelfEpochs.set(workId, next);
    return next;
  };

  const bumpProgressEpoch = (workId: number): number => {
    const next = (progressEpochs.get(workId) ?? 0) + 1;
    progressEpochs.set(workId, next);
    return next;
  };

  const transport = createProgressTransport({
    send: (workId, body, { keepalive, signal }) => {
      const api = useUserApi();
      if (keepalive) {
        return api.history.upsert({ params: { workId }, body }, { context: { keepalive: true } });
      }
      return api.history.upsert({ params: { workId }, body }, signal ? { signal } : undefined);
    },
    onApplied: (workId, summary) => {
      bumpProgressEpoch(workId);
      progressByWorkId.value[workId] = summary;
    },
    onError: handleApiError,
  });

  const shelfItems = computed<Array<UserShelfItem>>(() =>
    shelfPageEntries.value.map((entry) => {
      const savedAt = shelfSavedAtByWorkId.value[entry.work.id] ?? entry.savedAt;
      const readingProgress = progressByWorkId.value[entry.work.id] ?? null;
      return {
        work: entry.work,
        savedAt,
        readingProgress,
        hasNewChapter: computeHasNewChapter(
          entry.work.lastChapterPublishedAt,
          readingProgress?.lastReadAt ?? null,
        ),
      };
    }),
  );

  const historyItems = computed<Array<UserHistoryItem>>(() =>
    historyPageWorks.value.flatMap((work) => {
      const readingProgress = progressByWorkId.value[work.id];
      return readingProgress ? [{ work, readingProgress }] : [];
    }),
  );

  const shelfPageCount = computed(() =>
    Math.max(1, Math.ceil(shelfTotal.value / USER_SHELF_PAGE_LIMIT)),
  );
  const historyPageCount = computed(() =>
    Math.max(1, Math.ceil(historyTotal.value / USER_SHELF_PAGE_LIMIT)),
  );

  const isInShelf = (workId: number): boolean =>
    typeof shelfSavedAtByWorkId.value[workId] === 'string';

  const hasShelfStatus = (workId: number): boolean =>
    Object.hasOwn(shelfSavedAtByWorkId.value, workId);

  const getCachedProgress = (workId: number): UserReadingProgressSummary | null =>
    progressByWorkId.value[workId] ?? null;

  const hasCachedProgress = (workId: number): boolean =>
    Object.hasOwn(progressByWorkId.value, workId);

  const hasInFlightHistoryWrite = (workId: number): boolean => transport.hasInFlight(workId);

  const resetState = () => {
    sessionEpoch += 1;
    shelfEpoch += 1;
    historyEpoch += 1;
    shelfEpochs.clear();
    progressEpochs.clear();
    transport.reset();
    shelfSavedAtByWorkId.value = {};
    progressByWorkId.value = {};
    shelfPageEntries.value = [];
    shelfTotal.value = 0;
    shelfPage.value = 1;
    shelfLoading.value = false;
    shelfLoaded.value = false;
    shelfError.value = '';
    shelfFilter.value = 'all';
    shelfSort.value = UserShelfSort.SAVED_AT;
    historyPageWorks.value = [];
    historyTotal.value = 0;
    historyPage.value = 1;
    historyLoading.value = false;
    historyLoaded.value = false;
    historyError.value = '';
    historyFilter.value = 'all';
    togglingWorkIds.value = {};
    mutating.value = false;
  };

  const executePagedFetch = async <TItem>(
    page: number,
    options: PagedFetchOptions<TItem>,
  ): Promise<void> => {
    if (import.meta.server) return;
    if (!useUserAuthStore().isLoggedIn) {
      options.clearItems();
      options.totalRef.value = 0;
      options.pageRef.value = 1;
      options.loadedRef.value = false;
      return;
    }

    const targetPage = Math.max(1, Math.floor(page));
    const requestEpoch = options.bumpEpoch();
    options.errorRef.value = '';
    options.loadingRef.value = true;

    try {
      const result = await options.request(targetPage);
      if (requestEpoch !== options.getEpoch()) return;
      if (targetPage > 1 && result.items.length === 0) {
        if (result.total > 0) {
          const clampedPage = Math.max(1, Math.ceil(result.total / USER_SHELF_PAGE_LIMIT));
          if (clampedPage < targetPage) {
            await executePagedFetch(clampedPage, options);
            return;
          }
        } else {
          options.clearItems();
          options.totalRef.value = 0;
          options.pageRef.value = 1;
          options.loadedRef.value = true;
          return;
        }
      }
      options.applyItems(result.items);
      options.totalRef.value = result.total;
      options.pageRef.value = targetPage;
      options.loadedRef.value = true;
    } catch (error: unknown) {
      if (requestEpoch !== options.getEpoch()) return;
      handleApiError(error);
      if (requestEpoch !== options.getEpoch()) return;
      options.errorRef.value = resolveOrpcErrorMessage(error, options.fallbackError);
    } finally {
      if (requestEpoch === options.getEpoch()) {
        options.loadingRef.value = false;
      }
    }
  };

  const fetchShelf = async (page = 1) => {
    let startedShelfEpochs = new Map(shelfEpochs);
    let startedProgressEpochs = new Map(progressEpochs);
    let startedWriteEpochs = transport.snapshotWriteEpochs();
    await executePagedFetch<UserShelfItem>(page, {
      pageRef: shelfPage,
      totalRef: shelfTotal,
      loadingRef: shelfLoading,
      loadedRef: shelfLoaded,
      errorRef: shelfError,
      fallbackError: '书架加载失败，请重试',
      bumpEpoch: () => ++shelfEpoch,
      getEpoch: () => shelfEpoch,
      clearItems: () => {
        shelfPageEntries.value = [];
      },
      request: (targetPage) => {
        startedShelfEpochs = new Map(shelfEpochs);
        startedProgressEpochs = new Map(progressEpochs);
        startedWriteEpochs = transport.snapshotWriteEpochs();
        const contentType = shelfFilter.value === 'all' ? undefined : shelfFilter.value;
        return useUserApi().shelf.list({
          query: {
            page: targetPage,
            limit: USER_SHELF_PAGE_LIMIT,
            contentType,
            sort: shelfSort.value,
          },
        });
      },
      applyItems: (items) => {
        shelfPageEntries.value = items.map((item) => ({ work: item.work, savedAt: item.savedAt }));
        for (const item of items) {
          const workId = item.work.id;
          if ((shelfEpochs.get(workId) ?? 0) === (startedShelfEpochs.get(workId) ?? 0)) {
            shelfSavedAtByWorkId.value[workId] = item.savedAt;
          }
          const startedWrite = startedWriteEpochs.get(workId) ?? 0;
          if (
            (progressEpochs.get(workId) ?? 0) === (startedProgressEpochs.get(workId) ?? 0) &&
            transport.getWriteEpoch(workId) === startedWrite
          ) {
            progressByWorkId.value[workId] = item.readingProgress;
          }
        }
      },
    });
  };

  const fetchHistory = async (page = 1) => {
    let startedProgressEpochs = new Map(progressEpochs);
    let startedWriteEpochs = transport.snapshotWriteEpochs();
    await executePagedFetch<UserHistoryItem>(page, {
      pageRef: historyPage,
      totalRef: historyTotal,
      loadingRef: historyLoading,
      loadedRef: historyLoaded,
      errorRef: historyError,
      fallbackError: '阅读历史加载失败，请重试',
      bumpEpoch: () => ++historyEpoch,
      getEpoch: () => historyEpoch,
      clearItems: () => {
        historyPageWorks.value = [];
      },
      request: (targetPage) => {
        startedProgressEpochs = new Map(progressEpochs);
        startedWriteEpochs = transport.snapshotWriteEpochs();
        const contentType = historyFilter.value === 'all' ? undefined : historyFilter.value;
        return useUserApi().history.list({
          query: {
            page: targetPage,
            limit: USER_SHELF_PAGE_LIMIT,
            contentType,
          },
        });
      },
      applyItems: (items) => {
        historyPageWorks.value = items.map((item) => item.work);
        for (const item of items) {
          const workId = item.work.id;
          const startedWrite = startedWriteEpochs.get(workId) ?? 0;
          if (
            (progressEpochs.get(workId) ?? 0) === (startedProgressEpochs.get(workId) ?? 0) &&
            transport.getWriteEpoch(workId) === startedWrite
          ) {
            progressByWorkId.value[workId] = item.readingProgress;
          }
        }
      },
    });
  };

  const fetchWorkState = async (workId: number): Promise<UserWorkShelfState | null> => {
    if (import.meta.server) return null;
    if (!useUserAuthStore().isLoggedIn) return null;
    const requestSessionEpoch = sessionEpoch;
    if (transport.hasInFlight(workId)) {
      // 等待同作品在途写入（含 keepalive）完成后再查远端，避免服务端旧快照覆盖刚保存进度。
      await transport.waitIdle(workId);
      if (requestSessionEpoch !== sessionEpoch) return null;
    }

    const requestShelfEpoch = bumpShelfEpoch(workId);
    const requestProgressEpoch = bumpProgressEpoch(workId);
    const startedWriteEpoch = transport.getWriteEpoch(workId);
    try {
      const state = await useUserApi().shelf.getWorkState({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return null;

      const shelfFresh = shelfEpochs.get(workId) === requestShelfEpoch;
      const progressFresh =
        progressEpochs.get(workId) === requestProgressEpoch &&
        transport.getWriteEpoch(workId) === startedWriteEpoch;
      if (!shelfFresh && !progressFresh) return null;

      if (shelfFresh) {
        shelfSavedAtByWorkId.value[workId] = state.inShelf ? state.savedAt : null;
      }
      if (progressFresh) {
        progressByWorkId.value[workId] = state.readingProgress;
      }

      const savedAt = shelfFresh
        ? state.savedAt
        : (shelfSavedAtByWorkId.value[workId] ?? state.savedAt);
      const readingProgress = progressFresh
        ? state.readingProgress
        : (progressByWorkId.value[workId] ?? state.readingProgress);

      return {
        workId,
        inShelf: savedAt !== null,
        savedAt,
        readingProgress,
      };
    } catch (error: unknown) {
      if (requestSessionEpoch === sessionEpoch) {
        handleApiError(error);
      }
      return null;
    }
  };

  const addToShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    const requestSessionEpoch = sessionEpoch;
    bumpShelfEpoch(workId);
    try {
      const result = await useUserApi().shelf.add({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpShelfEpoch(workId);
      shelfSavedAtByWorkId.value[workId] = result.savedAt;
      return true;
    } catch (error: unknown) {
      if (requestSessionEpoch === sessionEpoch) {
        handleApiError(error);
      }
      throw error;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        togglingWorkIds.value[workId] = false;
      }
    }
  };

  const removeFromShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    const requestSessionEpoch = sessionEpoch;
    bumpShelfEpoch(workId);
    try {
      await useUserApi().shelf.remove({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpShelfEpoch(workId);
      shelfSavedAtByWorkId.value[workId] = null;
      const before = shelfPageEntries.value.length;
      shelfPageEntries.value = shelfPageEntries.value.filter((entry) => entry.work.id !== workId);
      if (shelfPageEntries.value.length < before) {
        shelfTotal.value = Math.max(0, shelfTotal.value - 1);
      }
      return false;
    } catch (error: unknown) {
      if (requestSessionEpoch === sessionEpoch) {
        handleApiError(error);
      }
      throw error;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        togglingWorkIds.value[workId] = false;
      }
    }
  };

  const toggleShelf = async (workId: number): Promise<boolean> => {
    if (togglingWorkIds.value[workId]) {
      return isInShelf(workId);
    }
    return isInShelf(workId) ? removeFromShelf(workId) : addToShelf(workId);
  };

  const batchRemoveShelf = async (workIds: Array<number>): Promise<number> => {
    if (workIds.length === 0) return 0;
    mutating.value = true;
    const requestSessionEpoch = sessionEpoch;
    try {
      const { removedCount } = await useUserApi().shelf.batchRemove({ body: { workIds } });
      if (requestSessionEpoch !== sessionEpoch) return removedCount;
      for (const id of new Set(workIds)) {
        bumpShelfEpoch(id);
        shelfSavedAtByWorkId.value[id] = null;
      }
      const nextTotal = Math.max(0, shelfTotal.value - removedCount);
      const nextPage = Math.min(
        shelfPage.value,
        Math.max(1, Math.ceil(nextTotal / USER_SHELF_PAGE_LIMIT)),
      );
      await fetchShelf(nextPage);
      return removedCount;
    } catch (error: unknown) {
      if (requestSessionEpoch === sessionEpoch) {
        handleApiError(error);
      }
      throw error;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        mutating.value = false;
      }
    }
  };

  const upsertHistory = (
    workId: number,
    body: UserUpsertHistoryBody,
    options?: { keepalive?: boolean },
  ): Promise<UserReadingProgressSummary | null> => {
    if (import.meta.server) return Promise.resolve(null);
    if (!useUserAuthStore().isLoggedIn) {
      transport.cancel(workId);
      return Promise.resolve(null);
    }
    return transport.write(workId, body, options);
  };

  const scheduleHistorySync = (
    workId: number,
    body: UserUpsertHistoryBody,
    options?: { onSynced?: (summary: UserReadingProgressSummary) => void },
  ) => {
    if (import.meta.server) return;
    if (!useUserAuthStore().isLoggedIn) return;
    transport.schedule(workId, body, options);
  };

  const batchRemoveHistory = async (workIds: Array<number>): Promise<number> => {
    if (workIds.length === 0) return 0;
    mutating.value = true;
    const requestSessionEpoch = sessionEpoch;
    try {
      const { removedCount } = await useUserApi().history.batchRemove({ body: { workIds } });
      if (requestSessionEpoch !== sessionEpoch) return removedCount;
      const removedSet = new Set(workIds);
      historyPageWorks.value = historyPageWorks.value.filter((work) => !removedSet.has(work.id));
      for (const id of removedSet) {
        transport.cancel(id);
        bumpProgressEpoch(id);
        progressByWorkId.value[id] = null;
      }
      const nextTotal = Math.max(0, historyTotal.value - removedCount);
      const nextPage = Math.min(
        historyPage.value,
        Math.max(1, Math.ceil(nextTotal / USER_SHELF_PAGE_LIMIT)),
      );
      await fetchHistory(nextPage);
      return removedCount;
    } catch (error: unknown) {
      if (requestSessionEpoch === sessionEpoch) {
        handleApiError(error);
      }
      throw error;
    } finally {
      if (requestSessionEpoch === sessionEpoch) {
        mutating.value = false;
      }
    }
  };

  onScopeDispose(() => {
    transport.reset();
  });

  return {
    shelfItems,
    shelfTotal,
    shelfPage,
    shelfPageCount,
    shelfLoading,
    shelfLoaded,
    shelfError,
    shelfFilter,
    shelfSort,
    historyItems,
    historyTotal,
    historyPage,
    historyPageCount,
    historyLoading,
    historyLoaded,
    historyError,
    historyFilter,
    togglingWorkIds,
    mutating,
    isInShelf,
    hasShelfStatus,
    getCachedProgress,
    hasCachedProgress,
    hasInFlightHistoryWrite,
    resetState,
    fetchShelf,
    fetchHistory,
    fetchWorkState,
    addToShelf,
    removeFromShelf,
    toggleShelf,
    batchRemoveShelf,
    upsertHistory,
    scheduleHistorySync,
    batchRemoveHistory,
  };
});
