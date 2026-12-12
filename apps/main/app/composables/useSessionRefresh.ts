import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';
import type { UserAuthResponse } from '@moelian/contracts/user';

type RefreshApi = Pick<ReturnType<typeof useUserApi>, 'session' | 'refresh'>;
export const useSessionRefresh = (
  api: RefreshApi,
  exclusive: (task: () => Promise<void>) => Promise<void>,
  onUser: (auth: UserAuthResponse | null) => void,
) => {
  const loading = ref(false);
  const nextCheck = ref<number | null>(null);
  let initialized = false;
  let pending: Promise<void> | undefined;
  let revision = 0;

  const display = (auth: UserAuthResponse | null) => {
    initialized = true;
    onUser(auth);
    nextCheck.value = auth ? Date.now() + auth.expiresIn * 1000 - USER_RENEW_AHEAD_MS : null;
  };

  const restore = async () => {
    // 拿到跨页锁后重新检查 Cookie，其他页面可能已完成轮换。
    try {
      const auth = await api.session();
      if (auth === null) return display(null);
      if (auth.expiresIn * 1000 > USER_RENEW_AHEAD_MS) return display(auth);
    } catch (error: unknown) {
      if (extractOrpcErrorStatus(error) !== ERROR_STATUS_MAP.UNAUTHORIZED) throw error;
    }
    try {
      display(await api.refresh());
    } catch (error: unknown) {
      if (extractOrpcErrorStatus(error) !== ERROR_STATUS_MAP.UNAUTHORIZED) throw error;
      display(null);
    }
  };

  const sync = async () => {
    loading.value = true;
    try {
      let observed;
      do {
        observed = revision;
        // oxlint-disable-next-line no-await-in-loop -- 收到新的跨页登录事件后需串行重查
        await exclusive(restore);
      } while (observed !== revision);
    } catch {
      nextCheck.value = Date.now() + USER_RENEW_AHEAD_MS;
    } finally {
      pending = undefined;
      loading.value = false;
    }
  };

  const refresh = (force = false) => {
    if (force) revision++;
    if (pending) return pending;
    if (!force && initialized && (nextCheck.value === null || nextCheck.value > Date.now())) {
      return Promise.resolve();
    }
    pending = sync();
    return pending;
  };

  return { display, refresh, loading: readonly(loading), nextCheck: readonly(nextCheck) };
};
