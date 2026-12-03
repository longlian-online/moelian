interface ConfirmState {
  isVisible: boolean;
  title: string;
  message: string;
  icon: string;
  confirmText: string;
  onConfirm: () => void | Promise<void>;
}

const defaultState: ConfirmState = {
  isVisible: false,
  title: '',
  message: '',
  icon: 'mdi-help-circle',
  confirmText: '确认',
  onConfirm: () => {},
};

const dialogState = reactive<ConfirmState>({ ...defaultState });

export const showConfirm = (options: Partial<Omit<ConfirmState, 'isVisible'>>) => {
  Object.assign(dialogState, defaultState, options, { isVisible: true });
};

export const handleGlobalConfirm = () => {
  void dialogState.onConfirm();
  dialogState.isVisible = false;
};

const hideConfirm = () => {
  dialogState.isVisible = false;
};

export const useConfirm = () => ({
  dialogState,
  handleGlobalConfirm,
  hideConfirm,
  showConfirm,
});
