import type { UserReadingPosition } from '@moelian/contracts/user';
import { isMatchingChapterPosition } from '~/lib/shelf/format';

type ReadingPositionFor<TKind extends UserReadingPosition['kind']> = Extract<
  UserReadingPosition,
  { kind: TKind }
>;

export interface UseCloudChapterProgressOptions<TKind extends UserReadingPosition['kind']> {
  kind: TKind;
  workId: Readonly<Ref<number | null>>;
  chapterId: Readonly<Ref<number>>;
  loadedChapterId: Readonly<Ref<number | null>>;
  contentReady: Readonly<Ref<boolean>>;
  readCurrentPosition: () => ReadingPositionFor<TKind> | null;
  readPositionForChapter?: (chapterId: number) => ReadingPositionFor<TKind> | null;
  shouldSkipResetOnChapterChange?: () => boolean;
  restorePosition: (position: ReadingPositionFor<TKind>) => void | Promise<void>;
  resetLocalPosition: () => void;
}

type ProgressPhase =
  | { tag: 'idle'; preHydrateInteracted: boolean }
  | { tag: 'hydrating'; key: string; userInteracted: boolean; restoredFromCache: boolean }
  | { tag: 'standby'; key: string }
  | { tag: 'tracking'; key: string; dirty: boolean; dirtyGen: number };

export const useCloudChapterProgress = <TKind extends UserReadingPosition['kind']>(
  options: UseCloudChapterProgressOptions<TKind>,
) => {
  const authStore = useUserAuthStore();
  const shelfStore = useUserShelfStore();

  let phase: ProgressPhase = { tag: 'idle', preHydrateInteracted: false };
  let activeCycle = 0;
  let switchedAccount = false;

  // 经函数读取以避开 TS 跨 await 控制流窄化误判 phase 类型不变。
  const getPhase = (): ProgressPhase => phase;

  const resetCycle = (resetPosition: boolean, fromAccountSwitch = false) => {
    activeCycle += 1;
    phase = { tag: 'idle', preHydrateInteracted: false };
    switchedAccount = fromAccountSwitch;
    if (resetPosition) {
      options.resetLocalPosition();
    }
  };

  const scheduleCloudSync = (
    targetWorkId: number,
    targetChapterId: number,
    dirtyGen: number,
    cycle: number,
  ) => {
    if (!authStore.isLoggedIn || phase.tag !== 'tracking') return;
    const position = options.readCurrentPosition();
    if (!position) return;
    shelfStore.scheduleHistorySync(
      targetWorkId,
      { chapterId: targetChapterId, position },
      {
        onSynced: () => {
          if (activeCycle === cycle && phase.tag === 'tracking' && phase.dirtyGen === dirtyGen) {
            phase.dirty = false;
          }
        },
      },
    );
  };

  const flushDirtyProgress = (keepalive: boolean, overrideChapterId?: number) => {
    if (!authStore.isLoggedIn) return;
    const currentPhase = phase;
    const isDirtyTracking = currentPhase.tag === 'tracking' && currentPhase.dirty;
    const isDirtyHydrating = currentPhase.tag === 'hydrating' && currentPhase.userInteracted;
    if (!isDirtyTracking && !isDirtyHydrating) return;

    const targetWorkId = options.workId.value;
    const targetChapterId = overrideChapterId ?? options.chapterId.value;
    if (!targetWorkId || targetChapterId <= 0) return;
    const position =
      overrideChapterId !== undefined && options.readPositionForChapter
        ? options.readPositionForChapter(overrideChapterId)
        : options.readCurrentPosition();
    if (!position) return;

    const gen = currentPhase.tag === 'tracking' ? currentPhase.dirtyGen : 1;
    const cycle = activeCycle;
    // 立即清脏避免 pagehide 后紧跟 unmount 重复提交；若请求失败且期间无新操作再恢复脏标。
    phase = { tag: 'tracking', key: currentPhase.key, dirty: false, dirtyGen: gen };
    void (async () => {
      const summary = await shelfStore.upsertHistory(
        targetWorkId,
        { chapterId: targetChapterId, position },
        keepalive ? { keepalive: true } : undefined,
      );
      const latestPhase = getPhase();
      if (
        !summary &&
        activeCycle === cycle &&
        latestPhase.tag === 'tracking' &&
        latestPhase.dirtyGen === gen
      ) {
        latestPhase.dirty = true;
      }
    })();
  };

  const markUserProgress = () => {
    switchedAccount = false;
    if (phase.tag === 'idle') {
      phase.preHydrateInteracted = true;
      return;
    }
    if (phase.tag === 'hydrating') {
      phase.userInteracted = true;
      return;
    }
    const nextGen = phase.tag === 'tracking' ? phase.dirtyGen + 1 : 1;
    phase = { tag: 'tracking', key: phase.key, dirty: true, dirtyGen: nextGen };
    if (!authStore.isLoggedIn) return;
    const targetWorkId = options.workId.value;
    const targetChapterId = options.chapterId.value;
    if (!targetWorkId || targetChapterId <= 0) return;
    scheduleCloudSync(targetWorkId, targetChapterId, nextGen, activeCycle);
  };

  const handlePageHide = () => {
    flushDirtyProgress(true);
  };

  // 切换账号、退出登录或游客主动登录时清空旧会话状态与本地进度；首次会话恢复保留用户已有翻页。
  watch(
    [() => authStore.user?.id ?? null, () => authStore.loading, () => authStore.hydrated],
    ([nextUserId, nextLoading], [prevUserId, prevLoading, prevHydrated]) => {
      if (nextUserId === prevUserId) return;
      if (prevUserId === null && prevLoading && !prevHydrated) return;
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
      if (options.shouldSkipResetOnChapterChange?.()) {
        // 连续下滑跨章时不重置滚动与组件挂载，并标记用户已交互以避免旧云端书签回弹抢滚。
        activeCycle += 1;
        phase = { tag: 'idle', preHydrateInteracted: true };
        switchedAccount = false;
        return;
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
        if (phase.tag !== 'idle' && phase.key === key) return;

        const preInteracted = phase.tag === 'idle' ? phase.preHydrateInteracted : false;
        const cycle = activeCycle;
        const hydratingPhase: Extract<ProgressPhase, { tag: 'hydrating' }> = {
          tag: 'hydrating',
          key,
          userInteracted: preInteracted,
          restoredFromCache: false,
        };
        phase = hydratingPhase;

        // 命中本章缓存时先就地定位首屏，同时始终向远端校验最新进度。
        const cached = shelfStore.getCachedProgress(workId);
        if (
          !hydratingPhase.userInteracted &&
          isMatchingChapterPosition(cached, targetChapterId, options.kind)
        ) {
          hydratingPhase.restoredFromCache = true;
          await options.restorePosition(cached.position);
          if (cycle !== activeCycle) return;
        }

        const state = await shelfStore.fetchWorkState(workId);
        if (
          cycle !== activeCycle ||
          phase !== hydratingPhase ||
          authStore.user?.id !== userId ||
          options.workId.value !== workId ||
          options.chapterId.value !== targetChapterId
        ) {
          return;
        }
        // 远端校验失败时进入 standby，避免以第 0 页/0% 覆盖云端进度；用户主动操作后再恢复上报。
        if (!state) {
          phase = { tag: 'standby', key };
          return;
        }

        const remoteProgress = state.readingProgress;
        if (isMatchingChapterPosition(remoteProgress, targetChapterId, options.kind)) {
          if (!hydratingPhase.userInteracted) {
            phase = { tag: 'tracking', key, dirty: false, dirtyGen: 0 };
            await options.restorePosition(remoteProgress.position);
            return;
          }
          phase = { tag: 'tracking', key, dirty: true, dirtyGen: 1 };
          scheduleCloudSync(workId, targetChapterId, 1, cycle);
          return;
        }

        // 若此前仅凭本地旧缓存跳转，但远端历史已删除或已切章，先复位本地位置防止回写旧缓存。
        if (hydratingPhase.restoredFromCache && !hydratingPhase.userInteracted) {
          options.resetLocalPosition();
        }

        if (switchedAccount && !hydratingPhase.userInteracted) {
          phase = { tag: 'standby', key };
          return;
        }

        phase = { tag: 'tracking', key, dirty: true, dirtyGen: 1 };
        scheduleCloudSync(workId, targetChapterId, 1, cycle);
      },
      { immediate: true, flush: 'post' },
    );
  });

  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', handlePageHide);
    flushDirtyProgress(false);
    activeCycle += 1;
  });

  return {
    markUserProgress,
  };
};
