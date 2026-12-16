import type {
  UserChangePasswordBody,
  UserDeleteAccountBody,
  UserLoginBody,
  UserProfile,
  UserUpdateProfileBody,
} from '@moelian/contracts/user';
import { broadcastUserAuthChange } from '~/utils/userAccess';

import { useUserApi } from './useUserApi';

const inflightRefreshByNuxtApp = new WeakMap<object, Promise<UserProfile | null>>();

export const useUserAuth = () => {
  const nuxtApp = useNuxtApp();
  const user = useState<UserProfile | null>('user-auth:user', () => null);
  const loading = useState<boolean>('user-auth:loading', () => false);
  const initialized = useState<boolean>('user-auth:initialized', () => false);

  const refresh = async (options?: { silent?: boolean }): Promise<UserProfile | null> => {
    if (import.meta.server) {
      return null;
    }
    const existing = inflightRefreshByNuxtApp.get(nuxtApp);
    if (existing) {
      return existing;
    }

    const silent = options?.silent === true;
    if (!silent) {
      loading.value = true;
    }

    const task = (async (): Promise<UserProfile | null> => {
      try {
        const profile = await useUserApi().auth.session();
        user.value = profile;
        return profile;
      } catch {
        return user.value;
      } finally {
        initialized.value = true;
        if (!silent) {
          loading.value = false;
        }
        inflightRefreshByNuxtApp.delete(nuxtApp);
      }
    })();

    inflightRefreshByNuxtApp.set(nuxtApp, task);
    return task;
  };

  const login = async (body: UserLoginBody): Promise<UserProfile> => {
    const profile = await useUserApi().auth.login({ body });
    user.value = profile;
    initialized.value = true;
    broadcastUserAuthChange(nuxtApp);
    return profile;
  };

  const logout = async (): Promise<void> => {
    try {
      await useUserApi().auth.logout();
    } finally {
      user.value = null;
      broadcastUserAuthChange(nuxtApp);
    }
  };

  const updateProfile = async (body: UserUpdateProfileBody): Promise<UserProfile> => {
    const profile = await useUserApi().updateProfile({ body });
    user.value = profile;
    broadcastUserAuthChange(nuxtApp);
    return profile;
  };

  const changePassword = async (body: UserChangePasswordBody): Promise<void> => {
    await useUserApi().auth.changePassword({ body });
    user.value = null;
    broadcastUserAuthChange(nuxtApp);
  };

  const deleteAccount = async (body: UserDeleteAccountBody): Promise<void> => {
    await useUserApi().deleteAccount({ body });
    user.value = null;
    broadcastUserAuthChange(nuxtApp);
  };

  const clearLocalSession = (): void => {
    user.value = null;
    broadcastUserAuthChange(nuxtApp);
  };

  return {
    user,
    loading,
    initialized,
    refresh,
    login,
    logout,
    updateProfile,
    changePassword,
    deleteAccount,
    clearLocalSession,
  };
};
