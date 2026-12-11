import type { UserAuthResponse, UserProfile } from '@moelian/contracts/user';

export const useUserAuth = () => {
  const api = useUserApi();
  const user = useState<UserProfile | null>('user-profile', () => null);
  const ready = useState('user-ready', () => false);
  const loading = useState('user-loading', () => false);
  const version = useState('user-session-version', () => 0);

  const accept = (auth: UserAuthResponse | null) => {
    version.value += 1;
    writeUserToken(auth?.token ?? null);
    user.value = auth?.user ?? null;
    ready.value = true;
    loading.value = false;
  };

  const acceptProfile = (profile: UserProfile) => {
    version.value += 1;
    user.value = profile;
    ready.value = true;
    loading.value = false;
  };

  const refresh = async (force = false) => {
    if (!import.meta.client || loading.value || (ready.value && !force)) return;
    if (!readUserToken()) {
      accept(null);
      return;
    }
    const requestVersion = version.value;
    loading.value = true;
    try {
      const profile = await api.me();
      if (version.value === requestVersion) acceptProfile(profile);
    } catch (error: unknown) {
      if (version.value === requestVersion && extractOrpcErrorStatus(error) === 401) accept(null);
    } finally {
      if (version.value === requestVersion) loading.value = false;
    }
  };

  const logout = async () => {
    await api.logout();
    accept(null);
  };

  return {
    user: readonly(user),
    loading: readonly(loading),
    refresh,
    accept,
    logout,
  };
};
