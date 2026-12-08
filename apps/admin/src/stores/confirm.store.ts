import { create } from 'zustand';

export type ConfirmTone = 'accent' | 'warning' | 'danger';

export interface ConfirmOptions {
  readonly title: string;
  readonly description?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly tone?: ConfirmTone;
}

interface ResolvedConfirmOptions {
  readonly title: string;
  readonly description?: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly tone: ConfirmTone;
}

interface ConfirmState {
  readonly open: boolean;
  readonly options: ResolvedConfirmOptions | null;
  readonly resolver: ((confirmed: boolean) => void) | null;
  readonly openConfirm: (options: ConfirmOptions) => Promise<boolean>;
  readonly resolveConfirm: (confirmed: boolean) => void;
  readonly reset: () => void;
}

const DEFAULT_CONFIRM_LABEL = '确认';
const DEFAULT_CANCEL_LABEL = '取消';
const DEFAULT_CONFIRM_TONE: ConfirmTone = 'accent';

const normalizeConfirmOptions = (options: ConfirmOptions): ResolvedConfirmOptions => ({
  title: options.title,
  description: options.description,
  confirmLabel: options.confirmLabel ?? DEFAULT_CONFIRM_LABEL,
  cancelLabel: options.cancelLabel ?? DEFAULT_CANCEL_LABEL,
  tone: options.tone ?? DEFAULT_CONFIRM_TONE,
});

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  open: false,
  options: null,
  resolver: null,
  openConfirm: (options) => {
    const previousResolver = get().resolver;
    if (previousResolver !== null) {
      previousResolver(false);
    }
    return new Promise<boolean>((resolve) => {
      set({
        open: true,
        options: normalizeConfirmOptions(options),
        resolver: resolve,
      });
    });
  },
  resolveConfirm: (confirmed) => {
    const currentResolver = get().resolver;
    set({
      open: false,
      resolver: null,
    });
    currentResolver?.(confirmed);
  },
  reset: () => {
    const currentResolver = get().resolver;
    set({
      open: false,
      options: null,
      resolver: null,
    });
    currentResolver?.(false);
  },
}));

export const confirm = (options: ConfirmOptions): Promise<boolean> =>
  useConfirmStore.getState().openConfirm(options);
