export type UserAccountDialogView =
  | 'login'
  | 'register'
  | 'reset'
  | 'profile'
  | 'change'
  | 'delete';

// 将触发焦点元素保存在客户端 WeakMap，避免写入可序列化 useState。
const returnFocusByNuxtApp = new WeakMap<object, HTMLElement | null>();

export const useUserAccountDialog = () => {
  const nuxtApp = useNuxtApp();
  const open = useState<boolean>('user-account-dialog:open', () => false);
  const view = useState<UserAccountDialogView>('user-account-dialog:view', () => 'login');

  const openDialog = (
    nextView: UserAccountDialogView = 'login',
    triggerEl?: HTMLElement | null,
  ) => {
    if (import.meta.client) {
      const target =
        triggerEl ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      returnFocusByNuxtApp.set(nuxtApp, target);
    }
    view.value = nextView;
    open.value = true;
  };

  const closeDialog = () => {
    open.value = false;
  };

  const restoreFocus = () => {
    if (!import.meta.client) return;
    const target = returnFocusByNuxtApp.get(nuxtApp);
    returnFocusByNuxtApp.delete(nuxtApp);
    if (target?.isConnected) {
      target.focus();
    }
  };

  return {
    open,
    view,
    openDialog,
    closeDialog,
    restoreFocus,
  };
};
