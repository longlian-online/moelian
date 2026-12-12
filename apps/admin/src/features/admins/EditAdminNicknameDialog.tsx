import { Button, FieldError, Input, Label, Modal, Spinner, TextField, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { commitProfileUpdate } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { AdminUpdateBodySchema } from '@moelian/contracts/admin';
import type { AdminListItem } from '@moelian/contracts/admin';

export interface EditAdminNicknameDialogProps {
  isOpen: boolean;
  admin: AdminListItem | null;
  onOpenChange: (open: boolean) => void;
}

interface EditNicknameBodyProps {
  admin: AdminListItem;
  isSubmitting: boolean;
  onSubmittingChange: (submitting: boolean) => void;
  onClose: () => void;
}

const EditNicknameBody = ({
  admin,
  isSubmitting,
  onSubmittingChange,
  onClose,
}: EditNicknameBodyProps) => {
  const queryClient = useQueryClient();
  const [nickname, setNickname] = useState(admin.nickname);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const parsed = AdminUpdateBodySchema.safeParse({ nickname });
    if (!parsed.success) {
      setNicknameError(parsed.error.issues[0]?.message ?? '昵称格式无效');
      return;
    }

    setNicknameError(null);
    setFormError(null);
    onSubmittingChange(true);

    const { error } = await safe(
      orpcClient.admin.admins.update({
        params: { id: admin.id },
        body: parsed.data,
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      setFormError(resolveOrpcErrorMessage(error, '更新昵称失败，请稍后重试'));
      return;
    }

    const currentAdmin = useAuthStore.getState().admin;
    if (currentAdmin !== null && currentAdmin.id === admin.id) {
      commitProfileUpdate({
        ...currentAdmin,
        nickname: parsed.data.nickname,
      });
      void queryClient.invalidateQueries({ queryKey: orpc.auth.me.key() });
    }
    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
    toast.success('成员昵称已更新');
    onClose();
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <Pencil aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <div className="min-w-0">
          <Modal.Heading>编辑成员昵称</Modal.Heading>
          <p className="truncate text-xs text-muted">@{admin.username}</p>
        </div>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          <TextField
            fullWidth
            isDisabled={isSubmitting}
            isInvalid={nicknameError !== null}
            name="edit-admin-nickname"
            value={nickname}
            onChange={(value) => {
              setNickname(value);
              if (nicknameError !== null) {
                setNicknameError(null);
              }
              if (formError !== null) {
                setFormError(null);
              }
            }}
          >
            <Label>显示昵称</Label>
            <Input placeholder="请输入显示昵称（最多 32 个字符）" variant="secondary" />
            {nicknameError !== null ? <FieldError>{nicknameError}</FieldError> : null}
          </TextField>

          {formError !== null ? <FormAlertBanner message={formError} /> : null}
        </div>
      </Modal.Body>

      <Modal.Footer>
        <Button isDisabled={isSubmitting} type="button" variant="tertiary" onPress={onClose}>
          取消
        </Button>
        <Button isPending={isSubmitting} type="submit" variant="primary">
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>保存中…</span>
              </>
            ) : (
              '保存昵称'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const EditAdminNicknameDialog = ({
  isOpen,
  admin,
  onOpenChange,
}: EditAdminNicknameDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const effectiveOpen = isOpen && admin !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (isSubmitting && !nextOpen) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-105">
          {admin !== null ? (
            <EditNicknameBody
              key={`${openSession}-${admin.id}`}
              admin={admin}
              isSubmitting={isSubmitting}
              onClose={() => onOpenChange(false)}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
