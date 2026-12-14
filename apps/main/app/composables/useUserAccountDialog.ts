type AccountDialogView = 'login' | 'register' | 'reset' | 'change';

export const useUserAccountDialog = () => {
  const open = useState<boolean>('user-account-dialog-open', () => false);
  const view = useState<AccountDialogView>('user-account-dialog-view', () => 'login');

  const openDialog = (nextView: AccountDialogView = 'login') => {
    view.value = nextView;
    open.value = true;
  };

  const closeDialog = () => {
    open.value = false;
  };

  return {
    open,
    view,
    openDialog,
    closeDialog,
  };
};
