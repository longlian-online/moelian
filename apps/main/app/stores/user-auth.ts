import type {
  UserChangePasswordBody,
  UserCheckRegistrationBody,
  UserDeleteAccountBody,
  UserLoginBody,
  UserProfile,
  UserRegisterBody,
  UserRegistrationConflicts,
  UserResetPasswordBody,
  UserSendCodeBody,
  UserSendCodeResponse,
  UserUpdateProfileBody,
} from '@moelian/contracts/user';
import { createUserAuthChannel } from '~/lib/account/auth-channel';

const isUnauthorizedError = (error: unknown): boolean =>
  extractOrpcErrorCode(error) === 'UNAUTHORIZED' || extractOrpcErrorStatus(error) === 401;

const register = (body: UserRegisterBody): Promise<UserProfile> =>
  useUserApi().auth.register({ body });

const sendVerificationCode = (
  body: UserSendCodeBody,
  options?: { signal?: AbortSignal },
): Promise<UserSendCodeResponse> => useUserApi().auth.sendCode({ body }, options);

const checkRegistration = (
  body: UserCheckRegistrationBody,
  options?: { signal?: AbortSignal },
): Promise<UserRegistrationConflicts> => useUserApi().auth.checkRegistration({ body }, options);

export const useUserAuthStore = defineStore('user-auth', () => {
  const user = ref<UserProfile | null>(null);
  const loading = ref(false);
  const hydrated = ref(false);
  const signingOut = ref(false);

  const isLoggedIn = computed(() => user.value !== null);

  // 请求代次、取消句柄与跨标签页通道归属本 Store 实例，避免跨 SSR 请求共享或写入 payload。
  let sessionEpoch = 0;
  let inflightRefresh: Promise<UserProfile | null> | null = null;
  let refreshController: AbortController | null = null;
  let activeNonSilentController: AbortController | null = null;
  const channel = createUserAuthChannel();

  const invalidateInflightRefresh = () => {
    sessionEpoch += 1;
    if (refreshController) {
      const controller = refreshController;
      refreshController = null;
      inflightRefresh = null;
      if (activeNonSilentController === controller) {
        activeNonSilentController = null;
        loading.value = false;
      }
      controller.abort();
    }
  };

  const clearSessionLocally = () => {
    invalidateInflightRefresh();
    user.value = null;
    hydrated.value = true;
    channel.notify();
  };

  const invalidateSessionOnUnauthorized = (error: unknown): boolean => {
    if (!isUnauthorizedError(error)) {
      return false;
    }
    clearSessionLocally();
    return true;
  };

  const refresh = (options?: { silent?: boolean }): Promise<UserProfile | null> => {
    if (import.meta.server) {
      return Promise.resolve(null);
    }
    if (inflightRefresh) {
      return inflightRefresh;
    }

    const silent = options?.silent === true;
    const requestEpoch = ++sessionEpoch;
    const controller = new AbortController();
    refreshController = controller;
    if (!silent) {
      activeNonSilentController = controller;
      loading.value = true;
    }

    const task = (async (): Promise<UserProfile | null> => {
      try {
        const profile = await useUserApi().auth.session(undefined, { signal: controller.signal });
        if (requestEpoch === sessionEpoch && !controller.signal.aborted) {
          user.value = profile;
          hydrated.value = true;
        }
        return user.value;
      } catch {
        if (requestEpoch === sessionEpoch && !controller.signal.aborted) {
          hydrated.value = true;
        }
        return user.value;
      } finally {
        if (refreshController === controller) {
          refreshController = null;
          inflightRefresh = null;
        }
        if (activeNonSilentController === controller) {
          activeNonSilentController = null;
          loading.value = false;
        }
      }
    })();

    inflightRefresh = task;
    return task;
  };

  const login = async (body: UserLoginBody): Promise<UserProfile> => {
    invalidateInflightRefresh();
    const profile = await useUserApi().auth.login({ body });
    invalidateInflightRefresh();
    user.value = profile;
    hydrated.value = true;
    channel.notify();
    return profile;
  };

  const logout = async (): Promise<void> => {
    if (signingOut.value) return;
    signingOut.value = true;
    invalidateInflightRefresh();
    try {
      await useUserApi().auth.logout();
      clearSessionLocally();
    } catch (error: unknown) {
      if (isUnauthorizedError(error)) {
        // 服务端会话已失效或被其他设备撤销，按幂等退出清理本地状态。
        clearSessionLocally();
        return;
      }
      throw error;
    } finally {
      signingOut.value = false;
    }
  };

  const updateProfile = async (body: UserUpdateProfileBody): Promise<UserProfile> => {
    invalidateInflightRefresh();
    try {
      const profile = await useUserApi().updateProfile({ body });
      invalidateInflightRefresh();
      user.value = profile;
      channel.notify();
      return profile;
    } catch (error: unknown) {
      if (isUnauthorizedError(error)) {
        clearSessionLocally();
      }
      throw error;
    }
  };

  const setAvatar = (id: number, avatarUrl: string) => {
    if (user.value?.id !== id) return;
    invalidateInflightRefresh();
    user.value = { ...user.value, avatarUrl };
    channel.notify();
  };

  const changePassword = async (body: UserChangePasswordBody): Promise<void> => {
    invalidateInflightRefresh();
    try {
      await useUserApi().auth.changePassword({ body });
      clearSessionLocally();
    } catch (error: unknown) {
      if (isUnauthorizedError(error)) {
        clearSessionLocally();
      }
      throw error;
    }
  };

  const resetPassword = async (body: UserResetPasswordBody): Promise<void> => {
    invalidateInflightRefresh();
    await useUserApi().auth.resetPassword({ body });
    clearSessionLocally();
  };

  const deleteAccount = async (body: UserDeleteAccountBody): Promise<void> => {
    invalidateInflightRefresh();
    try {
      await useUserApi().deleteAccount({ body });
      clearSessionLocally();
    } catch (error: unknown) {
      if (isUnauthorizedError(error)) {
        clearSessionLocally();
      }
      throw error;
    }
  };

  const subscribeAuthChange = (onChange: () => void): (() => void) => channel.subscribe(onChange);

  onScopeDispose(() => {
    invalidateInflightRefresh();
    channel.close();
  });

  return {
    user,
    loading,
    hydrated,
    signingOut,
    isLoggedIn,
    refresh,
    login,
    register,
    sendVerificationCode,
    checkRegistration,
    logout,
    updateProfile,
    setAvatar,
    changePassword,
    resetPassword,
    deleteAccount,
    invalidateSessionOnUnauthorized,
    subscribeAuthChange,
  };
});
