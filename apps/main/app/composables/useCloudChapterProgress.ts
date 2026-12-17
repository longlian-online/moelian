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
  let switchedAccount = false;

  const clearLocalTimer = () => {
    if (localTimer) {
      clearTimeout(localTimer);
      localTimer = null;
    }
  };

  const resetCycle = (resetPosition: boolean, fromAccountSwitch = false) => {
    activeCycle += 1;
    dirtyGeneration += 1;
    clearLocalTimer();
    restoredKey = '';
    cloudSyncReady = false;
    userHasInteracted = false;
    dirty = false;
    switchedAccount = fromAccountSwitch;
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
    switchedAccount = false;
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

  // 切换账号、退出登录或游客主动登录时清空旧会话状态与本地进度；首次会话恢复（loading: true -> false）保留用户已产生的阅读操作。
  watch(
    [() => authStore.user?.id ?? null, () => authStore.loading],
    ([nextUserId, nextLoading], [prevUserId, prevLoading]) => {
      if (nextUserId === prevUserId) return;
      if (prevUserId === null && prevLoading) return;
      const fromAccountSwitch = nextUserId !== null && (prevUserId !== null || !nextLoading);
      resetCycle(true, fromAccountSwitch);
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

        // 命中本章缓存时先就地定位首屏，同时始终向远端校验最新进度，防止跨设备续读以旧缓存覆盖云端。
        const cached = shelfStore.getCachedProgress(workId);
        if (
          !userHasInteracted &&
          isMatchingChapterPosition(cached, targetChapterId, options.kind)
        ) {
          await options.restorePosition(cached.position);
          if (cycle !== activeCycle) return;
        }

        const state = await shelfStore.fetchWorkState(workId);
        if (
          cycle !== activeCycle ||
          authStore.user?.id !== userId ||
          options.workId.value !== workId ||
          options.chapterId.value !== targetChapterId
        ) {
          return;
        }
        // 网络异常或代次取消时 fetchWorkState 返回 null，保持 cloudSyncReady=false 避免旧位置覆盖云端进度。
        if (!state) return;
        const remoteProgress = state.readingProgress;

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

        // 切号或主动登录后若新账号进度不在本章，等待用户实际交互再上报，避免自动覆盖新账号历史。
        if (switchedAccount && !userHasInteracted) {
          cloudSyncReady = true;
          dirty = false;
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
