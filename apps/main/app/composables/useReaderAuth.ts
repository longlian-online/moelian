import type { ReaderAuthResponse, ReaderProfile } from '@moelian/contracts/reader';

export const useReaderAuth = () => {
  const api = useReaderApi();
  const reader = useState<ReaderProfile | null>('reader-profile', () => null);
  const ready = useState('reader-ready', () => false);
  const loading = useState('reader-loading', () => false);
  const version = useState('reader-session-version', () => 0);

  const accept = (auth: ReaderAuthResponse | null) => {
    version.value += 1;
    writeReaderToken(auth?.token ?? null);
    reader.value = auth?.reader ?? null;
    ready.value = true;
    loading.value = false;
  };

  const acceptProfile = (profile: ReaderProfile) => {
    version.value += 1;
    reader.value = profile;
    ready.value = true;
    loading.value = false;
  };

  const refresh = async (force = false) => {
    if (!import.meta.client || loading.value || (ready.value && !force)) return;
    if (!readReaderToken()) {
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
    reader: readonly(reader),
    loading: readonly(loading),
    refresh,
    accept,
    logout,
  };
};
