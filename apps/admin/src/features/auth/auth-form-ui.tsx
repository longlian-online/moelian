import { Button, Description, FieldError, InputGroup, Label, TextField } from '@heroui/react';
import { ORPCError } from '@orpc/client';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

import { useAuthStore } from '@/features/auth/auth.store';
import type { AppErrorCode } from '@moelian/contracts/errors';

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const ADMIN_DISABLED_CODE: AppErrorCode = 'ADMIN_DISABLED';
const UNAUTHORIZED_CODE: AppErrorCode = 'UNAUTHORIZED';

export const resolveAdminAvatarInitial = (nickname: string, username: string): string => {
  const trimmed = nickname.trim();
  for (const { segment } of GRAPHEME_SEGMENTER.segment(trimmed)) {
    return segment.toUpperCase();
  }
  return username.slice(0, 1).toUpperCase() || 'M';
};

export const extractOrpcErrorCode = (error: unknown): string | undefined =>
  error instanceof ORPCError && typeof error.code === 'string' ? error.code : undefined;

export const isSessionInvalidatedError = (error: unknown): boolean => {
  const code = extractOrpcErrorCode(error);
  if (code === ADMIN_DISABLED_CODE) {
    return true;
  }
  return code === UNAUTHORIZED_CODE && useAuthStore.getState().authStatus === 'unauthenticated';
};

// 在退场动画保持期间（useOverlayExitHold）重开弹窗时递增 key，确保子表单状态重置。
export const useDialogOpenSession = (isOpen: boolean): number => {
  const [prevOpen, setPrevOpen] = useState(false);
  const [openSession, setOpenSession] = useState(0);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setOpenSession((count) => count + 1);
    }
  }
  return openSession;
};

export interface FormAlertBannerProps {
  readonly message: string;
}

export const FormAlertBanner = ({ message }: FormAlertBannerProps) => (
  <div
    className="flex items-center gap-2 rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-sm text-danger-soft-foreground"
    role="alert"
  >
    <AlertCircle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
    <span>{message}</span>
  </div>
);

export interface PasswordFieldProps {
  readonly name: string;
  readonly label: string;
  readonly placeholder: string;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly isDisabled?: boolean;
  readonly error?: string | null;
  readonly description?: string;
  readonly toggleShowLabel: string;
  readonly toggleHideLabel: string;
}

export const PasswordField = ({
  name,
  label,
  placeholder,
  autoComplete,
  value,
  onChange,
  isDisabled = false,
  error = null,
  description,
  toggleShowLabel,
  toggleHideLabel,
}: PasswordFieldProps) => {
  const [visible, setVisible] = useState(false);

  return (
    <TextField
      fullWidth
      isDisabled={isDisabled}
      isInvalid={error !== null}
      name={name}
      value={value}
      onChange={onChange}
    >
      <Label>{label}</Label>
      <InputGroup fullWidth variant="secondary">
        <InputGroup.Input
          autoComplete={autoComplete}
          placeholder={placeholder}
          type={visible ? 'text' : 'password'}
        />
        <InputGroup.Suffix className="pe-1">
          <Button
            aria-label={visible ? toggleHideLabel : toggleShowLabel}
            isDisabled={isDisabled}
            isIconOnly
            size="sm"
            type="button"
            variant="ghost"
            onPress={() => setVisible((prev) => !prev)}
          >
            {visible ? (
              <EyeOff aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
            ) : (
              <Eye aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
            )}
          </Button>
        </InputGroup.Suffix>
      </InputGroup>
      {error !== null ? (
        <FieldError>{error}</FieldError>
      ) : description !== undefined ? (
        <Description>{description}</Description>
      ) : null}
    </TextField>
  );
};
