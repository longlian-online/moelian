import {
  Avatar,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
  toast,
} from '@heroui/react';
import { safe } from '@orpc/client';
import { RotateCcw, Trash2, UserRound } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  extractOrpcErrorCode,
  FormAlertBanner,
  isSessionInvalidatedError,
  resolveAdminAvatarInitial,
  useDialogOpenSession,
} from '@/features/auth/auth-form-ui';
import { commitProfileUpdate } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { orpcClient } from '@/lib/orpc';
import { AuthUpdateProfileBodySchema } from '@moelian/contracts/auth';
import type { AuthAdmin, AuthUpdateProfileBody } from '@moelian/contracts/auth';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

const RESOURCE_INVALID_CODE: AppErrorCode = 'RESOURCE_INVALID';

export interface ProfileAvatarSlotContext {
  readonly currentAvatarUrl: string | null;
  readonly previewAvatarUrl: string | null;
  readonly isClearingAvatar: boolean;
  readonly pendingAvatarId: number | null | undefined;
  readonly setPendingAvatar: (next: { readonly id: number; readonly previewUrl: string }) => void;
  readonly clearPendingAvatar: () => void;
  readonly disabled: boolean;
}

export interface ProfileDialogProps {
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly renderAvatarUpload?: (ctx: ProfileAvatarSlotContext) => ReactNode;
}

type AvatarDraft =
  | { readonly kind: 'keep' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'replace'; readonly id: number; readonly previewUrl: string };

interface ProfileDialogFormProps {
  readonly admin: AuthAdmin;
  readonly isSubmitting: boolean;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
  readonly renderAvatarUpload?: (ctx: ProfileAvatarSlotContext) => ReactNode;
}

const resolveAvatarPreview = (
  draft: AvatarDraft,
  currentAvatarUrl: string | null,
): string | null => {
  if (draft.kind === 'replace') {
    return draft.previewUrl;
  }
  return draft.kind === 'clear' ? null : currentAvatarUrl;
};

const resolvePendingAvatarId = (draft: AvatarDraft): number | null | undefined => {
  if (draft.kind === 'replace') {
    return draft.id;
  }
  return draft.kind === 'clear' ? null : undefined;
};

const ProfileDialogForm = ({
  admin,
  isSubmitting,
  onSubmittingChange,
  onClose,
  renderAvatarUpload,
}: ProfileDialogFormProps) => {
  const [nickname, setNickname] = useState(admin.nickname);
  const [avatarDraft, setAvatarDraft] = useState<AvatarDraft>({ kind: 'keep' });
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const previewAvatarUrl = resolveAvatarPreview(avatarDraft, admin.avatarUrl);
  const pendingAvatarId = resolvePendingAvatarId(avatarDraft);
  const displayNickname = nickname.trim() || admin.nickname;

  const avatarSlotContext: ProfileAvatarSlotContext = {
    currentAvatarUrl: admin.avatarUrl,
    previewAvatarUrl,
    isClearingAvatar: avatarDraft.kind === 'clear',
    pendingAvatarId,
    setPendingAvatar: (next) => {
      setAvatarDraft({ kind: 'replace', id: next.id, previewUrl: next.previewUrl });
      setFormError(null);
    },
    clearPendingAvatar: () => {
      setAvatarDraft({ kind: 'keep' });
    },
    disabled: isSubmitting,
  };

  const handleNicknameChange = (nextValue: string): void => {
    setNickname(nextValue);
    if (nicknameError !== null) {
      setNicknameError(null);
    }
    if (formError !== null) {
      setFormError(null);
    }
  };

  const submitProfile = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const rawBody: AuthUpdateProfileBody =
      pendingAvatarId !== undefined ? { nickname, avatarId: pendingAvatarId } : { nickname };

    const parsed = AuthUpdateProfileBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const nicknameIssue = parsed.error.issues.find((issue) => issue.path[0] === 'nickname');
      if (nicknameIssue !== undefined) {
        setNicknameError(nicknameIssue.message);
        setFormError(null);
      } else {
        setNicknameError(null);
        setFormError(parsed.error.issues[0]?.message ?? APP_ERRORS.RESOURCE_INVALID.message);
      }
      return;
    }

    setNicknameError(null);
    setFormError(null);
    onSubmittingChange(true);

    const { data, error } = await safe(orpcClient.auth.updateProfile({ body: parsed.data }));
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      if (extractOrpcErrorCode(error) === RESOURCE_INVALID_CODE) {
        setFormError(APP_ERRORS.RESOURCE_INVALID.message);
        return;
      }
      setFormError('保存个人资料失败，请稍后重试');
      return;
    }

    commitProfileUpdate(data);
    toast.success('个人资料已更新');
    onClose();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submitProfile();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <UserRound aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>个人资料</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="flex flex-col gap-5 py-4">
        <div className="flex items-center gap-4 rounded-2xl border border-separator bg-surface-secondary/60 p-4">
          <Avatar className="size-14 shrink-0 text-base" color="accent" size="lg" variant="soft">
            {previewAvatarUrl !== null ? (
              <Avatar.Image alt={displayNickname} src={previewAvatarUrl} />
            ) : null}
            <Avatar.Fallback>
              {resolveAdminAvatarInitial(displayNickname, admin.username)}
            </Avatar.Fallback>
          </Avatar>

          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{displayNickname}</p>
              <p className="truncate text-xs text-muted">@{admin.username}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {renderAvatarUpload?.(avatarSlotContext)}
              {admin.avatarUrl !== null && avatarDraft.kind !== 'replace' ? (
                avatarDraft.kind === 'clear' ? (
                  <Button
                    isDisabled={isSubmitting}
                    size="sm"
                    type="button"
                    variant="tertiary"
                    onPress={() => {
                      setAvatarDraft({ kind: 'keep' });
                      setFormError(null);
                    }}
                  >
                    <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    撤销清除
                  </Button>
                ) : (
                  <Button
                    isDisabled={isSubmitting}
                    size="sm"
                    type="button"
                    variant="tertiary"
                    onPress={() => {
                      setAvatarDraft({ kind: 'clear' });
                      setFormError(null);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    清除头像
                  </Button>
                )
              ) : null}
            </div>
          </div>
        </div>

        <TextField
          fullWidth
          isDisabled={isSubmitting}
          isInvalid={nicknameError !== null}
          name="nickname"
          value={nickname}
          onChange={handleNicknameChange}
        >
          <Label>显示昵称</Label>
          <Input placeholder="请输入显示昵称（最多 32 个字符）" variant="secondary" />
          {nicknameError !== null ? <FieldError>{nicknameError}</FieldError> : null}
        </TextField>

        {formError !== null ? <FormAlertBanner message={formError} /> : null}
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
              '保存资料'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const ProfileDialog = ({ isOpen, onOpenChange, renderAvatarUpload }: ProfileDialogProps) => {
  const admin = useAuthStore((state) => state.admin);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const effectiveOpen = isOpen && admin !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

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
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-[440px]">
          {admin !== null ? (
            <ProfileDialogForm
              key={openSession}
              admin={admin}
              isSubmitting={isSubmitting}
              renderAvatarUpload={renderAvatarUpload}
              onClose={() => onOpenChange(false)}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
