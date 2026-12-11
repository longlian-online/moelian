import {
  Avatar,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  ProgressBar,
  Spinner,
  TextField,
  toast,
} from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, RotateCcw, Trash2, Undo2, UserRound } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { resolveAdminAvatarInitial } from '@/features/auth/admin-avatar';
import { commitProfileUpdate } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { AVATAR_ASPECT_RATIO, CoverCropDialog } from '@/features/media/CoverCropDialog';
import { useCoverCrop } from '@/features/media/useCoverCrop';
import { useDeferredResourceUpload } from '@/features/media/useDeferredResourceUpload';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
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
  const [clearRequested, setClearRequested] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverCrop = useCoverCrop();
  const deferredUpload = useDeferredResourceUpload('Avatar');
  const { uploadProgress } = deferredUpload;

  const previewAvatarUrl = coverCrop.previewUrl ?? (clearRequested ? null : admin.avatarUrl);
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

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (file === null) {
      return;
    }
    setFormError(null);
    coverCrop.selectFile(file);
    onCropOpenChange(true);
  };

  const handleCancelPress = (): void => {
    if (deferredUpload.abortUpload()) {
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

    let avatarIdToSubmit: number | null | undefined;
    if (coverCrop.coverFile !== null) {
      const uploadResult = await deferredUpload.uploadIfNeeded(
        coverCrop.coverFile,
        '头像上传失败，请稍后重试',
      );
      if (uploadResult.status !== 'uploaded') {
        onSubmittingChange(false);
        if (uploadResult.status === 'session-invalidated') {
          onClose();
          return;
        }
        if (uploadResult.status === 'aborted') {
          toast.info('已取消头像上传');
          return;
        }
        setFormError(uploadResult.message);
        return;
      }
      avatarIdToSubmit = uploadResult.resourceId;
    } else if (clearRequested) {
      avatarIdToSubmit = null;
    }

    const body: AuthUpdateProfileBody =
      avatarIdToSubmit !== undefined
        ? { nickname: parsed.data.nickname, avatarId: avatarIdToSubmit }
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
        deferredUpload.invalidateCache();
        setFormError(message);
        toast.danger(message);
        return;
      }
      setFormError(message);
      return;
    }

    deferredUpload.invalidateCache();
    commitProfileUpdate(data);
    void queryClient.invalidateQueries({ queryKey: orpc.auth.me.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.list.key() });
    coverCrop.clearCover();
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
              className="
                flex items-center gap-4 rounded-2xl border border-separator bg-surface-secondary/60
                p-4
              "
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
                    onChange={handleFileChange}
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

                  {coverCrop.coverFile !== null ? (
                    <Button
                      isDisabled={isSubmitting}
                      size="sm"
                      type="button"
                      variant="tertiary"
                      onPress={() => {
                        deferredUpload.invalidateCache();
                        coverCrop.clearCover();
                        setFormError(null);
                      }}
                    >
                      <Undo2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      撤销新头像
                    </Button>
                  ) : admin.avatarUrl !== null ? (
                    clearRequested ? (
                      <Button
                        isDisabled={isSubmitting}
                        size="sm"
                        type="button"
                        variant="tertiary"
                        onPress={() => {
                          setClearRequested(false);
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
                          setClearRequested(true);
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

            {uploadProgress !== null ? (
              <ProgressBar
                aria-label="头像上传进度"
                color="accent"
                size="sm"
                value={uploadProgress.percent}
              >
                <Label className="text-xs text-muted">正在上传头像（{uploadProgress.speed}）</Label>
                <ProgressBar.Output className="text-xs tabular-nums" />
                <ProgressBar.Track>
                  <ProgressBar.Fill />
                </ProgressBar.Track>
              </ProgressBar>
            ) : null}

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

      <CoverCropDialog
        aspect={AVATAR_ASPECT_RATIO}
        cropShape="round"
        fileName={coverCrop.sourceFileName}
        imageSrc={coverCrop.cropSourceUrl}
        open={coverCrop.cropDialogOpen}
        title="裁剪头像"
        onCancel={() => {
          coverCrop.cancelCrop();
          onCropOpenChange(false);
        }}
        onConfirm={(croppedFile) => {
          deferredUpload.invalidateCache();
          setClearRequested(false);
          setFormError(null);
          coverCrop.confirmCrop(croppedFile);
          onCropOpenChange(false);
        }}
      />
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
