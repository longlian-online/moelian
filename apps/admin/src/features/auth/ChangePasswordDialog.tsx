import { Button, Modal, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { PasswordField } from '@/features/auth/auth-form-ui';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpcClient } from '@/lib/orpc';
import { useDialogOpenSession } from '@/lib/ui-hooks';
import { AuthChangePasswordBodySchema } from '@moelian/contracts/auth';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

const CURRENT_PASSWORD_INVALID_CODE: AppErrorCode = 'CURRENT_PASSWORD_INVALID';

export interface ChangePasswordDialogProps {
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface PasswordFieldErrors {
  readonly currentPassword: string | null;
  readonly newPassword: string | null;
  readonly confirmPassword: string | null;
}

interface ChangePasswordFormProps {
  readonly isSubmitting: boolean;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
}

const PASSWORD_RULE_HINT = '6 至 18 位，须含大小写字母与数字，仅允许字母、数字与点号（.）';

const validateChangePasswordForm = (
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): PasswordFieldErrors => {
  let currentPasswordError: string | null = null;
  let newPasswordError: string | null = null;
  let confirmPasswordError: string | null = null;

  const parsed = AuthChangePasswordBodySchema.safeParse({
    currentPassword,
    newPassword,
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'currentPassword' && currentPasswordError === null) {
        currentPasswordError = issue.message;
      } else if (field === 'newPassword' && newPasswordError === null) {
        newPasswordError = issue.message;
      }
    }
  }

  if (newPasswordError === null && currentPassword.length > 0 && newPassword === currentPassword) {
    newPasswordError = '新密码不能与当前密码相同';
  }

  if (confirmPassword.length === 0) {
    confirmPasswordError = '请再次输入新密码';
  } else if (confirmPassword !== newPassword) {
    confirmPasswordError = '两次输入的新密码不一致';
  }

  return {
    currentPassword: currentPasswordError,
    newPassword: newPasswordError,
    confirmPassword: confirmPasswordError,
  };
};

const ChangePasswordForm = ({
  isSubmitting,
  onSubmittingChange,
  onClose,
}: ChangePasswordFormProps) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [newError, setNewError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const submitChangePassword = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const errors = validateChangePasswordForm(currentPassword, newPassword, confirmPassword);
    if (
      errors.currentPassword !== null ||
      errors.newPassword !== null ||
      errors.confirmPassword !== null
    ) {
      setCurrentError(errors.currentPassword);
      setNewError(errors.newPassword);
      setConfirmError(errors.confirmPassword);
      setFormError(null);
      return;
    }

    setCurrentError(null);
    setNewError(null);
    setConfirmError(null);
    setFormError(null);
    onSubmittingChange(true);

    const { error } = await safe(
      orpcClient.auth.changePassword({
        body: { currentPassword, newPassword },
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (extractOrpcErrorCode(error) === CURRENT_PASSWORD_INVALID_CODE) {
        setCurrentError(APP_ERRORS.CURRENT_PASSWORD_INVALID.message);
        return;
      }
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      setFormError('修改密码失败，请稍后重试');
      return;
    }

    toast.success('密码修改成功，其他设备登录已自动失效');
    onClose();
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submitChangePassword();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <KeyRound aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>修改密码</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          <PasswordField
            autoComplete="current-password"
            error={currentError}
            isDisabled={isSubmitting}
            label="当前密码"
            name="currentPassword"
            placeholder="请输入当前密码"
            toggleHideLabel="隐藏当前密码"
            toggleShowLabel="显示当前密码"
            value={currentPassword}
            onChange={(nextValue) => {
              setCurrentPassword(nextValue);
              if (currentError !== null) {
                setCurrentError(null);
              }
              if (formError !== null) {
                setFormError(null);
              }
            }}
          />

          <PasswordField
            autoComplete="new-password"
            description={PASSWORD_RULE_HINT}
            error={newError}
            isDisabled={isSubmitting}
            label="新密码"
            name="newPassword"
            placeholder="请输入新密码"
            toggleHideLabel="隐藏新密码"
            toggleShowLabel="显示新密码"
            value={newPassword}
            onChange={(nextValue) => {
              setNewPassword(nextValue);
              if (newError !== null) {
                setNewError(null);
              }
              if (formError !== null) {
                setFormError(null);
              }
            }}
          />

          <PasswordField
            autoComplete="new-password"
            error={confirmError}
            isDisabled={isSubmitting}
            label="确认新密码"
            name="confirmPassword"
            placeholder="请再次输入新密码"
            toggleHideLabel="隐藏确认密码"
            toggleShowLabel="显示确认密码"
            value={confirmPassword}
            onChange={(nextValue) => {
              setConfirmPassword(nextValue);
              if (confirmError !== null) {
                setConfirmError(null);
              }
              if (formError !== null) {
                setFormError(null);
              }
            }}
          />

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
                <span>提交中…</span>
              </>
            ) : (
              '确认修改'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const ChangePasswordDialog = ({ isOpen, onOpenChange }: ChangePasswordDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const openSession = useDialogOpenSession(isOpen);

  const handleOpenChange = (nextOpen: boolean): void => {
    if (isSubmitting && !nextOpen) {
      return;
    }
    onOpenChange(nextOpen);
  };

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={isOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-110">
          <ChangePasswordForm
            key={openSession}
            isSubmitting={isSubmitting}
            onClose={() => onOpenChange(false)}
            onSubmittingChange={setIsSubmitting}
          />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
