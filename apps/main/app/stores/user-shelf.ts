import type {
  UserHistoryItem,
  UserMergeLocalShelfBody,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfSort,
  UserUpsertHistoryBody,
  UserWorkShelfState,
} from '@moelian/contracts/user';
import type { ShelfContentFilter, ShelfReadFilter, ShelfSerialFilter } from '~/lib/shelf/format';

const HISTORY_SYNC_DEBOUNCE_MS = 1500;
const PAGE_LIMIT = 50;

export const useUserShelfStore = defineStore('user-shelf', () => {
  const shelfItems = ref<Array<UserShelfItem>>([]);
  const shelfTotal = ref(0);
  const shelfPage = ref(1);
  const shelfLoading = ref(false);
  const shelfLoadingMore = ref(false);
  const shelfError = ref('');
  const shelfFilter = ref<ShelfContentFilter>('all');
  const shelfSerialFilter = ref<ShelfSerialFilter>('all');
  const shelfReadFilter = ref<ShelfReadFilter>('all');
  const shelfKey = ref('');
  const shelfSort = ref<UserShelfSort>('SAVED_AT');

  const historyItems = ref<Array<UserHistoryItem>>([]);
  const historyTotal = ref(0);
  const historyPage = ref(1);
  const historyLoading = ref(false);
  const historyLoadingMore = ref(false);
  const historyError = ref('');
  const historyFilter = ref<ShelfContentFilter>('all');
  const historySerialFilter = ref<ShelfSerialFilter>('all');
  const historyKey = ref('');

  const workStates = ref<Record<number, UserWorkShelfState>>({});
  const togglingWorkIds = ref<Record<number, boolean>>({});
  const mutating = ref(false);

  let mergedForUserId: number | null = null;
  let shelfEpoch = 0;
  let historyEpoch = 0;
  const pendingHistoryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const pendingHistoryPayloads = new Map<number, UserUpsertHistoryBody>();

  const shelfHasMore = computed(() => shelfItems.value.length < shelfTotal.value);
  const historyHasMore = computed(() => historyItems.value.length < historyTotal.value);

  const clearPendingSyncs = () => {
    for (const timer of pendingHistoryTimers.values()) {
      clearTimeout(timer);
    }
    pendingHistoryTimers.clear();
    pendingHistoryPayloads.clear();
  };

  const resetState = () => {
    shelfEpoch += 1;
    historyEpoch += 1;
    mergedForUserId = null;
    clearPendingSyncs();
    shelfItems.value = [];
    shelfTotal.value = 0;
    shelfPage.value = 1;
    shelfLoading.value = false;
    shelfLoadingMore.value = false;
    shelfError.value = '';
    shelfFilter.value = 'all';
    shelfSerialFilter.value = 'all';
    shelfReadFilter.value = 'all';
    shelfKey.value = '';
    shelfSort.value = 'SAVED_AT';
    historyItems.value = [];
    historyTotal.value = 0;
    historyPage.value = 1;
    historyLoading.value = false;
    historyLoadingMore.value = false;
    historyError.value = '';
    historyFilter.value = 'all';
    historySerialFilter.value = 'all';
    historyKey.value = '';
    workStates.value = {};
    togglingWorkIds.value = {};
  };

  const fetchShelf = async (options?: { append?: boolean }) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) {
      shelfItems.value = [];
      shelfTotal.value = 0;
      return;
    }

    const append = options?.append === true;
    const targetPage = append ? shelfPage.value + 1 : 1;
    const requestEpoch = ++shelfEpoch;
    shelfError.value = '';
    if (append) {
      shelfLoadingMore.value = true;
    } else {
      shelfLoading.value = true;
    }

    try {
      const contentType = shelfFilter.value === 'all' ? undefined : shelfFilter.value;
      const serialStatus = shelfSerialFilter.value === 'all' ? undefined : shelfSerialFilter.value;
      const readStatus = shelfReadFilter.value === 'all' ? undefined : shelfReadFilter.value;
      const trimmedKey = shelfKey.value.trim();
      const result = await useUserApi().shelf.list({
        query: {
          page: targetPage,
          limit: PAGE_LIMIT,
          contentType,
          serialStatus,
          readStatus,
          key: trimmedKey || undefined,
          sort: shelfSort.value,
        },
      });
      if (requestEpoch !== shelfEpoch) return;
      shelfItems.value = append ? [...shelfItems.value, ...result.items] : result.items;
      shelfTotal.value = result.total;
      shelfPage.value = targetPage;
    } catch (error: unknown) {
      if (requestEpoch !== shelfEpoch) return;
      shelfError.value = resolveOrpcErrorMessage(error, '书架加载失败，请重试');
    } finally {
      if (requestEpoch === shelfEpoch) {
        shelfLoading.value = false;
        shelfLoadingMore.value = false;
      }
    }
  };

  const fetchHistory = async (options?: { append?: boolean }) => {
    if (import.meta.server) return;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) {
      historyItems.value = [];
      historyTotal.value = 0;
      return;
    }

    const append = options?.append === true;
    const targetPage = append ? historyPage.value + 1 : 1;
    const requestEpoch = ++historyEpoch;
    historyError.value = '';
    if (append) {
      historyLoadingMore.value = true;
    } else {
      historyLoading.value = true;
    }

    try {
      const contentType = historyFilter.value === 'all' ? undefined : historyFilter.value;
      const serialStatus =
        historySerialFilter.value === 'all' ? undefined : historySerialFilter.value;
      const trimmedKey = historyKey.value.trim();
      const result = await useUserApi().history.list({
        query: {
          page: targetPage,
          limit: PAGE_LIMIT,
          contentType,
          serialStatus,
          key: trimmedKey || undefined,
        },
      });
      if (requestEpoch !== historyEpoch) return;
      historyItems.value = append ? [...historyItems.value, ...result.items] : result.items;
      historyTotal.value = result.total;
      historyPage.value = targetPage;
    } catch (error: unknown) {
      if (requestEpoch !== historyEpoch) return;
      historyError.value = resolveOrpcErrorMessage(error, '阅读历史加载失败，请重试');
    } finally {
      if (requestEpoch === historyEpoch) {
        historyLoading.value = false;
        historyLoadingMore.value = false;
      }
    }
  };

  const fetchWorkState = async (workId: number): Promise<UserWorkShelfState | null> => {
    if (import.meta.server) return null;
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    try {
      const state = await useUserApi().shelf.getWorkState({ params: { workId } });
      workStates.value[workId] = state;
      return state;
    } catch {
      return null;
    }
  };

  const addToShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    try {
      const result = await useUserApi().shelf.add({ params: { workId } });
      const prev = workStates.value[workId];
      workStates.value[workId] = {
        workId,
        inShelf: true,
        savedAt: result.savedAt,
        readingProgress: prev?.readingProgress ?? null,
      };
      for (const item of historyItems.value) {
        if (item.work.id === workId) item.inShelf = true;
      }
      return true;
    } finally {
      togglingWorkIds.value[workId] = false;
    }
  };

  const removeFromShelf = async (workId: number): Promise<boolean> => {
    togglingWorkIds.value[workId] = true;
    try {
      await useUserApi().shelf.remove({ params: { workId } });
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
      for (const item of historyItems.value) {
        if (item.work.id === workId) item.inShelf = false;
      }
      return false;
    } finally {
      togglingWorkIds.value[workId] = false;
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
    try {
      const { removedCount } = await useUserApi().shelf.batchRemove({ body: { workIds } });
      const removedSet = new Set(workIds);
      shelfItems.value = shelfItems.value.filter((item) => !removedSet.has(item.work.id));
      shelfTotal.value = Math.max(0, shelfTotal.value - removedCount);
      for (const id of removedSet) {
        const prev = workStates.value[id];
        if (prev) {
          workStates.value[id] = { ...prev, inShelf: false, savedAt: null };
        }
      }
      for (const item of historyItems.value) {
        if (removedSet.has(item.work.id)) item.inShelf = false;
      }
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
    const authStore = useUserAuthStore();
    if (!authStore.isLoggedIn) return null;
    try {
      const summary = await useUserApi().history.upsert({ params: { workId }, body });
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
      const timer = pendingHistoryTimers.get(id);
      if (timer) {
        clearTimeout(timer);
        pendingHistoryTimers.delete(id);
      }
      const payload = pendingHistoryPayloads.get(id);
      pendingHistoryPayloads.delete(id);
      if (payload) {
        void upsertHistory(id, payload);
      }
    }
  };

  const batchRemoveHistory = async (workIds: Array<number>): Promise<number> => {
    if (workIds.length === 0) return 0;
    mutating.value = true;
    try {
      const { removedCount } = await useUserApi().history.batchRemove({ body: { workIds } });
      const removedSet = new Set(workIds);
      historyItems.value = historyItems.value.filter((item) => !removedSet.has(item.work.id));
      historyTotal.value = Math.max(0, historyTotal.value - removedCount);
      for (const item of shelfItems.value) {
        if (removedSet.has(item.work.id)) {
          item.readingProgress = null;
          item.hasNewChapter = false;
        }
      }
      for (const id of removedSet) {
        const prev = workStates.value[id];
        if (prev) {
          workStates.value[id] = { ...prev, readingProgress: null };
        }
      }
      useReadingProgress().removeWorkProgress(workIds);
      return removedCount;
    } finally {
      mutating.value = false;
    }
  };

  const clearHistory = async (): Promise<number> => {
    mutating.value = true;
    try {
      const { removedCount } = await useUserApi().history.clear();
      historyItems.value = [];
      historyTotal.value = 0;
      historyPage.value = 1;
      for (const item of shelfItems.value) {
        item.readingProgress = null;
        item.hasNewChapter = false;
      }
      for (const state of Object.values(workStates.value)) {
        state.readingProgress = null;
      }
      useReadingProgress().clearAllProgress();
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
    mergedForUserId = userId;

    const localRecords = useReadingProgress().listAllProgress();
    const histories: NonNullable<UserMergeLocalShelfBody['histories']> = [];
    for (const record of localRecords) {
      if (!record.workId || record.workId <= 0 || record.chapterId <= 0) continue;
      histories.push({
        workId: record.workId,
        chapterId: record.chapterId,
        position: record.position,
        clientUpdatedAt: new Date(record.updatedAt).toISOString(),
      });
    }
    if (histories.length === 0) return;

    try {
      await useUserApi().shelf.mergeLocal({ body: { histories: histories.slice(0, 200) } });
    } catch {
      // pass
    }
  };

  onScopeDispose(() => {
    clearPendingSyncs();
  });

  return {
    shelfItems,
    shelfTotal,
    shelfLoading,
    shelfLoadingMore,
    shelfError,
    shelfFilter,
    shelfSerialFilter,
    shelfReadFilter,
    shelfKey,
    shelfSort,
    shelfHasMore,
    historyItems,
    historyTotal,
    historyLoading,
    historyLoadingMore,
    historyError,
    historyFilter,
    historySerialFilter,
    historyKey,
    historyHasMore,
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
    clearHistory,
    mergeLocalProgressIfNeeded,
  };
});
