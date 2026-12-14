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
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, RotateCcw, Trash2, Undo2, UserRound } from 'lucide-react';
import { useRef, useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { resolveAdminAvatarInitial } from '@/features/auth/admin-avatar';
import { commitProfileUpdate } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { MediaUploadProgress } from '@/features/media/MediaUploadProgress';
import { useImageFileDrop } from '@/features/media/useImageFileDrop';
import { useStagedMedia } from '@/features/media/useStagedMedia';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { cn } from '@/lib/tv';
import { AuthUpdateProfileBodySchema } from '@moelian/contracts/auth';
import type { AuthAdmin, AuthUpdateProfileBody } from '@moelian/contracts/auth';
import type { AppErrorCode } from '@moelian/contracts/errors';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

const RESOURCE_INVALID_CODE: AppErrorCode = 'RESOURCE_INVALID';

export interface ProfileDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ProfileDialogFormProps {
  admin: AuthAdmin;
  isSubmitting: boolean;
  onSubmittingChange: (submitting: boolean) => void;
  onCropOpenChange: (open: boolean) => void;
  onClose: () => void;
}

const ProfileDialogForm = ({
  admin,
  isSubmitting,
  onSubmittingChange,
  onCropOpenChange,
  onClose,
}: ProfileDialogFormProps) => {
  const queryClient = useQueryClient();
  const [nickname, setNickname] = useState(admin.nickname);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const media = useStagedMedia({
    preset: 'avatar',
    onCropOpenChange,
    onChange: () => setFormError(null),
  });
  const { uploadProgress } = media;
  const { isDraggingOver, dropProps } = useImageFileDrop({
    isDisabled: isSubmitting || media.cropDialogProps.open,
    onFile: media.selectFile,
  });

  const previewAvatarUrl = media.resolvePreviewUrl(admin.avatarUrl);
  const displayNickname = nickname.trim() || admin.nickname;

  const handleNicknameChange = (nextValue: string): void => {
    setNickname(nextValue);
    if (nicknameError !== null) {
      setNicknameError(null);
    }
    if (formError !== null) {
      setFormError(null);
    }
  };

  const handleCancelPress = (): void => {
    if (media.abortUpload()) {
      return;
    }
    if (!isSubmitting) {
      onClose();
    }
  };

  const submitProfile = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const parsed = AuthUpdateProfileBodySchema.safeParse({ nickname });
    if (!parsed.success) {
      const nicknameIssue = parsed.error.issues.find((issue) => issue.path[0] === 'nickname');
      if (nicknameIssue !== undefined) {
        setNicknameError(nicknameIssue.message);
        setFormError(null);
      } else {
        setNicknameError(null);
        setFormError(parsed.error.issues[0]?.message ?? '请检查表单内容');
      }
      return;
    }

    setNicknameError(null);
    setFormError(null);
    onSubmittingChange(true);

    const uploadResult = await media.resolveForSubmit(undefined);
    if (uploadResult.status !== 'ready') {
      onSubmittingChange(false);
      if (uploadResult.status === 'session-invalidated') {
        onClose();
        return;
      }
      if (uploadResult.status === 'aborted') {
        toast.info(media.presetConfig.uploadCancelledMessage);
        return;
      }
      setFormError(uploadResult.message);
      return;
    }

    const body: AuthUpdateProfileBody =
      uploadResult.resourceId !== undefined
        ? { nickname: parsed.data.nickname, avatarId: uploadResult.resourceId }
        : { nickname: parsed.data.nickname };

    const { data, error } = await safe(orpcClient.auth.updateProfile({ body }));
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      const message = resolveOrpcErrorMessage(error, '保存个人资料失败，请稍后重试');
      if (extractOrpcErrorCode(error) === RESOURCE_INVALID_CODE) {
        media.invalidateUploadCache();
        setFormError(message);
        toast.danger(message);
        return;
      }
      setFormError(message);
      return;
    }

    media.reset();
    commitProfileUpdate(data);
    void queryClient.invalidateQueries({ queryKey: orpc.auth.me.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.list.key() });
    toast.success('个人资料已更新');
    onClose();
  };

  return (
    <>
      <form
        className="flex min-h-0 flex-1 flex-col"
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

        <Modal.Body className="studio-scrollbar py-4">
          <div className="flex flex-col gap-5">
            <div
              className={cn(
                `
                  flex items-center gap-4 rounded-2xl border bg-surface-secondary/60 p-4
                  transition-colors duration-state
                `,
                isDraggingOver
                  ? 'border-dashed border-accent bg-accent-soft/30'
                  : 'border-separator',
              )}
              data-testid="profile-avatar-dropzone"
              {...dropProps}
            >
              <Avatar
                className="size-14 shrink-0 text-base"
                color="accent"
                size="lg"
                variant="soft"
              >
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
                  <input
                    ref={fileInputRef}
                    accept={ADMIN_ASSET_ACCEPT}
                    aria-label="选择头像文件"
                    className="hidden"
                    type="file"
                    onChange={media.handleFileInputChange}
                  />
                  <Button
                    isDisabled={isSubmitting}
                    size="sm"
                    type="button"
                    variant="secondary"
                    onPress={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    更换头像
                  </Button>

                  {media.state.kind === 'staged' ? (
                    <Button
                      isDisabled={isSubmitting}
                      size="sm"
                      type="button"
                      variant="tertiary"
                      onPress={media.reset}
                    >
                      <Undo2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      撤销新头像
                    </Button>
                  ) : admin.avatarUrl !== null ? (
                    media.state.kind === 'cleared' ? (
                      <Button
                        isDisabled={isSubmitting}
                        size="sm"
                        type="button"
                        variant="tertiary"
                        onPress={media.reset}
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
                        onPress={media.markCleared}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        清除头像
                      </Button>
                    )
                  ) : null}
                </div>
              </div>
            </div>

            <MediaUploadProgress
              ariaLabel={media.presetConfig.uploadProgressAriaLabel}
              label={media.presetConfig.uploadProgressLabel}
              progress={uploadProgress}
            />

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
          </div>
        </Modal.Body>

        <Modal.Footer>
          <Button
            isDisabled={isSubmitting && uploadProgress === null}
            type="button"
            variant="tertiary"
            onPress={handleCancelPress}
          >
            {uploadProgress !== null ? '取消上传' : '取消'}
          </Button>
          <Button isPending={isSubmitting} type="submit" variant="primary">
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>{uploadProgress !== null ? '上传中…' : '保存中…'}</span>
                </>
              ) : (
                '保存资料'
              )
            }
          </Button>
        </Modal.Footer>
      </form>

      <CoverCropDialog {...media.cropDialogProps} />
    </>
  );
};

export const ProfileDialog = ({ isOpen, onOpenChange }: ProfileDialogProps) => {
  const admin = useAuthStore((state) => state.admin);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cropOpenSession, setCropOpenSession] = useState<number | null>(null);
  const effectiveOpen = isOpen && admin !== null;
  const openSession = useDialogOpenSession(effectiveOpen);
  const isCropOpen = effectiveOpen && cropOpenSession === openSession;

  const handleOpenChange = (nextOpen: boolean): void => {
    if ((isSubmitting || isCropOpen) && !nextOpen) {
      return;
    }
    onOpenChange(nextOpen);
  };

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting && !isCropOpen}
      isKeyboardDismissDisabled={isSubmitting || isCropOpen}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-110">
          {admin !== null ? (
            <ProfileDialogForm
              key={openSession}
              admin={admin}
              isSubmitting={isSubmitting}
              onClose={() => onOpenChange(false)}
              onCropOpenChange={(open) => setCropOpenSession(open ? openSession : null)}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
