import type { UserReadingPosition, UserReadingProgressSummary } from '@moelian/contracts/user';

const DEFAULT_LOCAL_DEBOUNCE_MS = 400;

export interface UseCloudChapterProgressOptions<TPosition extends UserReadingPosition> {
  kind: TPosition['kind'];
  workId: Readonly<Ref<number | null>>;
  chapterId: Readonly<Ref<number>>;
  loadedChapterId: Readonly<Ref<number | null>>;
  contentReady: Readonly<Ref<boolean>>;
  debounceMs?: number;
  readCurrentPosition: () => TPosition | null;
  restorePosition: (position: TPosition) => void | Promise<void>;
  resetLocalPosition: () => void;
}

const isMatchingChapterPosition = <TPosition extends UserReadingPosition>(
  progress: UserReadingProgressSummary | null,
  targetChapterId: number,
  kind: TPosition['kind'],
): progress is UserReadingProgressSummary & { position: TPosition } =>
  Boolean(
    progress?.chapterAvailable &&
    progress.chapterId === targetChapterId &&
    progress.position.kind === kind,
  );

export const useCloudChapterProgress = <TPosition extends UserReadingPosition>(
  options: UseCloudChapterProgressOptions<TPosition>,
) => {
  const authStore = useUserAuthStore();
  const shelfStore = useUserShelfStore();
  const debounceMs = options.debounceMs ?? DEFAULT_LOCAL_DEBOUNCE_MS;

  let localTimer: ReturnType<typeof setTimeout> | null = null;
  let restoredKey = '';
  let activeCycle = 0;
  let dirtyGeneration = 0;
  let cloudSyncReady = false;
  let userHasInteracted = false;
  let dirty = false;

  const clearLocalTimer = () => {
    if (localTimer) {
      clearTimeout(localTimer);
      localTimer = null;
    }
  };

  const resetCycle = (resetPosition: boolean) => {
    activeCycle += 1;
    dirtyGeneration += 1;
    clearLocalTimer();
    restoredKey = '';
    cloudSyncReady = false;
    userHasInteracted = false;
    dirty = false;
    if (resetPosition) {
      options.resetLocalPosition();
    }
  };

  const scheduleCloudSync = (
    targetWorkId: number,
    targetChapterId: number,
    gen: number,
    cycle: number,
  ) => {
    if (!authStore.isLoggedIn || !cloudSyncReady) return;
    const position = options.readCurrentPosition();
    if (!position) return;
    shelfStore.scheduleHistorySync(
      targetWorkId,
      { chapterId: targetChapterId, position },
      {
        onSynced: () => {
          if (dirtyGeneration === gen && activeCycle === cycle) {
            dirty = false;
          }
        },
      },
    );
  };

  const flushDirtyProgress = (keepalive: boolean, overrideChapterId?: number) => {
    clearLocalTimer();
    if (!authStore.isLoggedIn || !cloudSyncReady || !dirty) return;
    const targetWorkId = options.workId.value;
    const targetChapterId = overrideChapterId ?? options.chapterId.value;
    if (!targetWorkId || targetChapterId <= 0) return;
    const position = options.readCurrentPosition();
    if (!position) return;

    const gen = dirtyGeneration;
    const cycle = activeCycle;
    // 立即标记为非脏避免 pagehide 后紧跟 unmount 重复提交；若请求失败且期间无新操作再恢复脏标。
    dirty = false;
    void (async () => {
      const summary = await shelfStore.upsertHistory(
        targetWorkId,
        { chapterId: targetChapterId, position },
        keepalive ? { keepalive: true } : undefined,
      );
      if (!summary && dirtyGeneration === gen && activeCycle === cycle) {
        dirty = true;
      }
    })();
  };

  const markUserProgress = () => {
    userHasInteracted = true;
    cloudSyncReady = true;
    dirty = true;
    dirtyGeneration += 1;
    if (!authStore.isLoggedIn) return;
    const gen = dirtyGeneration;
    const cycle = activeCycle;
    clearLocalTimer();
    localTimer = setTimeout(() => {
      localTimer = null;
      if (cycle !== activeCycle) return;
      const targetWorkId = options.workId.value;
      const targetChapterId = options.chapterId.value;
      if (!targetWorkId || targetChapterId <= 0) return;
      scheduleCloudSync(targetWorkId, targetChapterId, gen, cycle);
    }, debounceMs);
  };

  const handlePageHide = () => {
    flushDirtyProgress(true);
  };

  // 切换账号或退出登录时立刻清空旧会话状态与本地进度，避免将旧账号进度写入新账号。
  watch(
    () => authStore.user?.id ?? null,
    (nextUserId, prevUserId) => {
      if (nextUserId === prevUserId) return;
      if (prevUserId !== null || !authStore.loading) {
        resetCycle(true);
      }
    },
  );

  // 站内复用阅读器切章时先落盘上一章未同步的脏进度，再清空状态迎接新章节。
  watch(
    () => options.chapterId.value,
    (nextChapterId, prevChapterId) => {
      if (nextChapterId === prevChapterId) return;
      if (prevChapterId > 0) {
        flushDirtyProgress(false, prevChapterId);
      }
      resetCycle(true);
    },
  );

  onMounted(() => {
    window.addEventListener('pagehide', handlePageHide);
    watch(
      [
        () => authStore.loading,
        () => authStore.user?.id ?? null,
        () => options.workId.value,
        () => options.chapterId.value,
        () => options.loadedChapterId.value,
        () => options.contentReady.value,
      ],
      async ([authLoading, userId, workId, targetChapterId, loadedChapterId, ready]) => {
        if (
          authLoading ||
          userId === null ||
          !workId ||
          targetChapterId <= 0 ||
          loadedChapterId !== targetChapterId ||
          !ready
        ) {
          return;
        }
        const key = `${userId}:${workId}:${targetChapterId}`;
        if (restoredKey === key) return;
        restoredKey = key;
        const cycle = activeCycle;

        const cached = shelfStore.getCachedProgress(workId);
        let remoteProgress: UserReadingProgressSummary | null;
        if (isMatchingChapterPosition(cached, targetChapterId, options.kind)) {
          remoteProgress = cached;
        } else {
          const state = await shelfStore.fetchWorkState(workId);
          if (
            cycle !== activeCycle ||
            authStore.user?.id !== userId ||
            options.workId.value !== workId ||
            options.chapterId.value !== targetChapterId
          ) {
            return;
          }
          // 网络异常或代次取消时 fetchWorkState 返回 null，保持 cloudSyncReady=false 避免第 0 页/0% 覆盖云端进度。
          if (!state) return;
          remoteProgress = state.readingProgress;
        }

        if (isMatchingChapterPosition(remoteProgress, targetChapterId, options.kind)) {
          if (!userHasInteracted) {
            await options.restorePosition(remoteProgress.position);
            if (cycle !== activeCycle) return;
            cloudSyncReady = true;
            dirty = false;
            return;
          }
          cloudSyncReady = true;
          dirty = true;
          dirtyGeneration += 1;
          scheduleCloudSync(workId, targetChapterId, dirtyGeneration, cycle);
          return;
        }

        // 首次阅读该作品或切换到新章节：记入阅读历史，落盘后自动清掉脏标。
        cloudSyncReady = true;
        dirty = true;
        dirtyGeneration += 1;
        scheduleCloudSync(workId, targetChapterId, dirtyGeneration, cycle);
      },
      { immediate: true, flush: 'post' },
    );
  });

  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', handlePageHide);
    flushDirtyProgress(false);
    activeCycle += 1;
    clearLocalTimer();
  });

  return {
    markUserProgress,
  };
};
