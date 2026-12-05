import { AlertDialog, Button } from '@heroui/react';

import { useConfirmStore } from '@/stores/confirm.store';
import type { ConfirmTone } from '@/stores/confirm.store';

const TONE_TO_BUTTON_VARIANT: Record<ConfirmTone, 'primary' | 'danger'> = {
  accent: 'primary',
  warning: 'primary',
  danger: 'danger',
};

export const ConfirmDialog = () => {
  const open = useConfirmStore((state) => state.open);
  const options = useConfirmStore((state) => state.options);
  const resolveConfirm = useConfirmStore((state) => state.resolveConfirm);

  const tone: ConfirmTone = options?.tone ?? 'accent';
  const isDanger = tone === 'danger';

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resolveConfirm(false);
    }
  };

  return (
    <AlertDialog.Backdrop
      isDismissable={!isDanger}
      isKeyboardDismissDisabled={isDanger}
      isOpen={open}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <AlertDialog.Container placement="center" size="sm">
        <AlertDialog.Dialog className="sm:max-w-[420px]">
          <AlertDialog.Header>
            <AlertDialog.Icon status={tone} />
            <AlertDialog.Heading>{options?.title ?? ''}</AlertDialog.Heading>
          </AlertDialog.Header>
          {options?.description ? (
            <AlertDialog.Body>
              <p className="text-sm leading-relaxed whitespace-pre-line text-muted">
                {options.description}
              </p>
            </AlertDialog.Body>
          ) : null}
          <AlertDialog.Footer>
            <Button variant="tertiary" onPress={() => resolveConfirm(false)}>
              {options?.cancelLabel ?? '取消'}
            </Button>
            <Button variant={TONE_TO_BUTTON_VARIANT[tone]} onPress={() => resolveConfirm(true)}>
              {options?.confirmLabel ?? '确认'}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
};
