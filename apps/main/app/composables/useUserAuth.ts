import type { UserChangePasswordBody, UserLoginBody, UserProfile } from '@moelian/contracts/user';

import { useSessionRefresh } from './useSessionRefresh';

type SessionApi = Pick<
  ReturnType<typeof useUserApi>,
  'login' | 'refresh' | 'logout' | 'session' | 'changePassword'
>;

const withUserLock = (task: () => Promise<void>) =>
  import.meta.client && 'locks' in navigator
    ? navigator.locks.request(USER_SESSION_CHANNEL, task)
    : task();

const sessions = new WeakMap<object, ReturnType<typeof createUserSession>>();

export const createUserSession = (api: SessionApi, exclusive = withUserLock) => {
  const user = shallowRef<UserProfile | null>(null);
  const { display, refresh, loading, nextCheck } = useSessionRefresh(api, exclusive, (auth) => {
    user.value = auth?.user ?? null;
  });
  const login = (body: UserLoginBody) =>
    exclusive(async () => {
      display(await api.login({ body }));
      notifyUserSessionChange();
    });

  const changePassword = (body: UserChangePasswordBody) =>
    exclusive(async () => {
      try {
        await api.changePassword({ body });
      } catch (error: unknown) {
        if (extractOrpcErrorCode(error) === 'UNAUTHORIZED') {
          display(null);
        }
        throw error;
      }
      display(null);
      notifyUserSessionChange();
    });

  const logout = () =>
    exclusive(async () => {
      await api.logout();
      display(null);
      notifyUserSessionChange();
    });

  return {
    user: readonly(user),
    loading,
    nextCheck,
    login,
    changePassword,
    logout,
    refresh,
  };
};

export const useUserAuth = () => {
  const app = useNuxtApp();
  const cached = sessions.get(app);
  if (cached) return cached;
  const session = createUserSession(useUserApi());
  sessions.set(app, session);
  return session;
};
