import type {
  UserHistoryItem,
  UserMergeLocalShelfBody,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfSort,
  UserUpsertHistoryBody,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { ShelfContentFilter } from '~/lib/shelf/format';

const HISTORY_SYNC_DEBOUNCE_MS = 1500;
const PAGE_LIMIT = 20;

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

  let mergedForUserId: number | null = null;
  let inflightMerge: { token: symbol; userId: number; promise: Promise<void> } | null = null;
  let sessionEpoch = 0;
  let shelfEpoch = 0;
  let historyEpoch = 0;
  const workStateEpochs = new Map<number, number>();
  const pendingHistoryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const pendingHistoryPayloads = new Map<number, UserUpsertHistoryBody>();

  const shelfPageCount = computed(() => Math.max(1, Math.ceil(shelfTotal.value / PAGE_LIMIT)));
  const historyPageCount = computed(() => Math.max(1, Math.ceil(historyTotal.value / PAGE_LIMIT)));

  const bumpWorkStateEpoch = (workId: number): number => {
    const next = (workStateEpochs.get(workId) ?? 0) + 1;
    workStateEpochs.set(workId, next);
    return next;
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
  };

  const resetState = () => {
    sessionEpoch += 1;
    shelfEpoch += 1;
    historyEpoch += 1;
    mergedForUserId = null;
    inflightMerge = null;
    workStateEpochs.clear();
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
      shelfItems.value = result.items;
      shelfTotal.value = result.total;
      shelfPage.value = targetPage;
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
      historyItems.value = result.items;
      historyTotal.value = result.total;
      historyPage.value = targetPage;
    } catch (error: unknown) {
      if (requestEpoch !== historyEpoch) return;
      historyError.value = resolveOrpcErrorMessage(error, '阅读历史加载失败，请重试');
    } finally {
      if (requestEpoch === historyEpoch) {
        historyLoading.value = false;
      }
    }
  };

  const fetchWorkState = async (workId: number): Promise<UserWorkShelfState | null> => {
    if (import.meta.server) return null;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    const requestSessionEpoch = sessionEpoch;
    const requestWorkEpoch = bumpWorkStateEpoch(workId);
    try {
      const state = await useUserApi().shelf.getWorkState({ params: { workId } });
      if (
        requestSessionEpoch !== sessionEpoch ||
        workStateEpochs.get(workId) !== requestWorkEpoch
      ) {
        return null;
      }
      workStates.value[workId] = state;
      return state;
    } catch {
      return null;
    }
  };

  const addToShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    const requestSessionEpoch = sessionEpoch;
    bumpWorkStateEpoch(workId);
    try {
      const result = await useUserApi().shelf.add({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpWorkStateEpoch(workId);
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: true,
        savedAt: result.savedAt,
        readingProgress: prev?.readingProgress ?? null,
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
    bumpWorkStateEpoch(workId);
    try {
      await useUserApi().shelf.remove({ params: { workId } });
      if (requestSessionEpoch !== sessionEpoch) return false;
      bumpWorkStateEpoch(workId);
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: false,
        savedAt: null,
        readingProgress: prev?.readingProgress ?? null,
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
        bumpWorkStateEpoch(id);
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

  const upsertHistory = async (
    workId: number,
    body: UserUpsertHistoryBody,
  ): Promise<UserReadingProgressSummary | null> => {
    if (import.meta.server) return null;
    cancelPendingHistorySync(workId);
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    const requestSessionEpoch = sessionEpoch;
    try {
      const summary = await useUserApi().history.upsert({ params: { workId }, body });
      if (requestSessionEpoch !== sessionEpoch) return null;
      bumpWorkStateEpoch(workId);
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: prev?.inShelf ?? false,
        savedAt: prev?.savedAt ?? null,
        readingProgress: summary,
      };
      return summary;
    } catch {
      return null;
    }
  };

  const scheduleHistorySync = (workId: number, body: UserUpsertHistoryBody) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return;
    pendingHistoryPayloads.set(workId, body);
    const existingTimer = pendingHistoryTimers.get(workId);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      pendingHistoryTimers.delete(workId);
      const payload = pendingHistoryPayloads.get(workId);
      pendingHistoryPayloads.delete(workId);
      if (payload) {
        void upsertHistory(workId, payload);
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
      const payload = pendingHistoryPayloads.get(id);
      cancelPendingHistorySync(id);
      if (payload) {
        void upsertHistory(id, payload);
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
      for (const item of shelfItems.value) {
        if (removedSet.has(item.work.id)) {
          item.readingProgress = null;
          item.hasNewChapter = false;
        }
      }
      for (const id of removedSet) {
        bumpWorkStateEpoch(id);
        const prev = workStates.value[id];
        if (prev) {
          workStates.value[id] = { ...prev, readingProgress: null };
        }
      }
      useReadingProgress().removeWorkProgress(workIds);
      const nextTotal = Math.max(0, historyTotal.value - removedCount);
      const nextPage = Math.min(historyPage.value, Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)));
      await fetchHistory(nextPage);
      return removedCount;
    } finally {
      mutating.value = false;
    }
  };

  const mergeLocalProgressIfNeeded = async () => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    const userId = authStore.user?.id;
    if (!userId || mergedForUserId === userId) return;
    if (inflightMerge?.userId === userId) {
      return inflightMerge.promise;
    }

    const guestRecords = useReadingProgress().listGuestProgress();
    const histories: NonNullable<UserMergeLocalShelfBody['histories']> = [];
    for (const record of guestRecords) {
      if (!record.workId || record.workId <= 0 || record.chapterId <= 0) continue;
      histories.push({
        workId: record.workId,
        chapterId: record.chapterId,
        position: record.position,
        clientUpdatedAt: new Date(record.updatedAt).toISOString(),
      });
    }
    if (histories.length === 0) {
      mergedForUserId = userId;
      return;
    }

    const requestSessionEpoch = sessionEpoch;
    const token = Symbol('shelf-merge');
    const promise = (async () => {
      try {
        await useUserApi().shelf.mergeLocal({ body: { histories: histories.slice(0, 200) } });
        if (requestSessionEpoch !== sessionEpoch) return;
        mergedForUserId = userId;
        useReadingProgress().claimGuestProgress(userId);
      } catch {
        if (requestSessionEpoch === sessionEpoch) {
          mergedForUserId = null;
        }
      } finally {
        if (inflightMerge?.token === token) {
          inflightMerge = null;
        }
      }
    })();

    inflightMerge = { token, userId, promise };
    return promise;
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
    mergeLocalProgressIfNeeded,
  };
});
