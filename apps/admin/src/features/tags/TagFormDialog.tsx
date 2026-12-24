import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  Modal,
  Radio,
  RadioGroup,
  Spinner,
  TextField,
  toast,
} from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { ImageOff, ImagePlus, RotateCcw, Tag, Trash2, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { MediaUploadProgress } from '@/features/media/MediaUploadProgress';
import { useImageFileDrop } from '@/features/media/useImageFileDrop';
import { useStagedMedia } from '@/features/media/useStagedMedia';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { cn } from '@/lib/tv';
import { AdminTagCreateBodySchema, AdminTagUpdateBodySchema } from '@moelian/contracts/admin';
import type { AdminTagListItem } from '@moelian/contracts/admin';
import { TagKindSchema } from '@moelian/contracts/common';
import type { TagKind } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';
import { ADMIN_ASSET_ACCEPT } from '@moelian/upload-engine/client';

const TAG_CONFLICT_CODE: AppErrorCode = 'TAG_CONFLICT';
const TAG_KIND_LOCKED_CODE: AppErrorCode = 'TAG_KIND_LOCKED';
const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';
const RESOURCE_INVALID_CODE: AppErrorCode = 'RESOURCE_INVALID';

export interface TagFormDialogProps {
  open: boolean;
  editingTag: AdminTagListItem | null;
  defaultKind?: TagKind;
  onOpenChange: (open: boolean) => void;
}

interface TagFormBodyProps {
  editingTag: AdminTagListItem | null;
  defaultKind: TagKind;
  isSubmitting: boolean;
  onSubmittingChange: (submitting: boolean) => void;
  onCropOpenChange: (open: boolean) => void;
  onClose: () => void;
}

const isTagKind = (value: string): value is TagKind => TagKindSchema.safeParse(value).success;

const TagFormBody = ({
  editingTag,
  defaultKind,
  isSubmitting,
  onSubmittingChange,
  onCropOpenChange,
  onClose,
}: TagFormBodyProps) => {
  const queryClient = useQueryClient();
  const isEditing = editingTag !== null;
  const isKindLocked = isEditing && editingTag.workTotal > 0;

  const [name, setName] = useState(editingTag?.name ?? '');
  const [kind, setKind] = useState<TagKind>(editingTag?.kind ?? defaultKind);
  const [nameError, setNameError] = useState<string | null>(null);
  const [kindError, setKindError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const media = useStagedMedia({
    preset: 'tagCover',
    onCropOpenChange,
    onChange: () => setFormError(null),
  });
  const { uploadProgress } = media;
  const { isDraggingOver, dropProps } = useImageFileDrop({
    isDisabled: isSubmitting || media.cropDialogProps.open,
    onFile: media.selectFile,
  });

  const existingCoverUrl = editingTag?.coverUrl ?? null;
  const previewCoverUrl = media.resolvePreviewUrl(existingCoverUrl);

  const handleCancelPress = (): void => {
    if (media.abortUpload()) {
      return;
    }
    if (!isSubmitting) {
      onClose();
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const parsed = isEditing
      ? AdminTagUpdateBodySchema.safeParse({
          name,
          kind: isKindLocked ? undefined : kind,
        })
      : AdminTagCreateBodySchema.safeParse({
          name,
          kind,
        });

    if (!parsed.success) {
      const nameIssue = parsed.error.issues.find((issue) => issue.path[0] === 'name');
      const kindIssue = parsed.error.issues.find((issue) => issue.path[0] === 'kind');
      setNameError(nameIssue?.message ?? null);
      setKindError(kindIssue?.message ?? null);
      setFormError(
        nameIssue === undefined && kindIssue === undefined
          ? (parsed.error.issues[0]?.message ?? '请检查表单内容')
          : null,
      );
      return;
    }

    setNameError(null);
    setKindError(null);
    setFormError(null);
    onSubmittingChange(true);

    const uploadResult = await media.resolveForSubmit(isEditing ? editingTag.coverId : undefined);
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

    const result = isEditing
      ? await safe(
          orpcClient.admin.tags.update({
            params: { id: editingTag.id },
            body: {
              name: parsed.data.name,
              ...(isKindLocked ? {} : { kind }),
              coverId: uploadResult.resourceId ?? null,
            },
          }),
        )
      : await safe(
          orpcClient.admin.tags.create({
            body: {
              name: parsed.data.name,
              kind,
              ...(uploadResult.resourceId !== undefined && uploadResult.resourceId !== null
                ? { coverId: uploadResult.resourceId }
                : {}),
            },
          }),
        );

    onSubmittingChange(false);

    if (result.error !== null) {
      if (isSessionInvalidatedError(result.error)) {
        onClose();
        return;
      }
      const code = extractOrpcErrorCode(result.error);
      const message = resolveOrpcErrorMessage(
        result.error,
        isEditing ? '更新标签失败，请稍后重试' : '创建标签失败，请稍后重试',
      );
      if (code === TAG_CONFLICT_CODE) {
        setNameError(message);
        return;
      }
      if (code === TAG_KIND_LOCKED_CODE) {
        setKindError(message);
        toast.warning(message);
        return;
      }
      if (code === RESOURCE_INVALID_CODE) {
        media.invalidateUploadCache();
        setFormError(message);
        toast.danger(message);
        return;
      }
      if (code === TAG_NOT_FOUND_CODE) {
        toast.warning(message);
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        onClose();
        return;
      }
      setFormError(message);
      return;
    }

    media.reset();
    void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
    toast.success(isEditing ? '标签已更新' : '标签已创建');
    onClose();
  };

  return (
    <>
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
            <Tag aria-hidden="true" className="size-5" strokeWidth={1.75} />
          </Modal.Icon>
          <Modal.Heading>{isEditing ? '编辑标签' : '新建标签'}</Modal.Heading>
        </Modal.Header>

        <Modal.Body className="studio-scrollbar py-4">
          <div className="flex flex-col gap-5">
            <TextField
              fullWidth
              isDisabled={isSubmitting}
              isInvalid={nameError !== null}
              name="tag-name"
              value={name}
              onChange={(value) => {
                setName(value);
                if (nameError !== null) {
                  setNameError(null);
                }
                if (formError !== null) {
                  setFormError(null);
                }
              }}
            >
              <Label>标签名称</Label>
              <Input placeholder="例如：校园、奇幻、HE（最多 32 个字符）" variant="secondary" />
              {nameError !== null ? <FieldError>{nameError}</FieldError> : null}
            </TextField>

            <RadioGroup
              isDisabled={isSubmitting || isKindLocked}
              isInvalid={kindError !== null}
              name="tag-kind"
              orientation="horizontal"
              value={kind}
              variant="secondary"
              onChange={(nextValue) => {
                if (isTagKind(nextValue)) {
                  setKind(nextValue);
                  if (kindError !== null) {
                    setKindError(null);
                  }
                }
              }}
            >
              <Label>分类类型</Label>
              {isKindLocked ? (
                <Description>
                  已有关联作品（{editingTag.workTotal} 部），不可变更分类类型
                </Description>
              ) : (
                <Description>题材可多选挂接，结局在单部作品中保持互斥单选</Description>
              )}
              <div className="flex flex-wrap gap-5 pt-1">
                <Radio value="Genre">
                  <Radio.Content>
                    <Radio.Control className="border border-border">
                      <Radio.Indicator />
                    </Radio.Control>
                    题材（Genre）
                  </Radio.Content>
                </Radio>
                <Radio value="Ending">
                  <Radio.Content>
                    <Radio.Control className="border border-border">
                      <Radio.Indicator />
                    </Radio.Control>
                    结局（Ending）
                  </Radio.Content>
                </Radio>
              </div>
              {kindError !== null ? <FieldError>{kindError}</FieldError> : null}
            </RadioGroup>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-foreground">标签封面（可选，4:3）</span>
              <div
                className={cn(
                  `
                    flex flex-wrap items-center gap-4 rounded-2xl border bg-surface-secondary/50
                    p-3.5 transition-colors duration-state
                  `,
                  isDraggingOver
                    ? 'border-dashed border-accent bg-accent-soft/30'
                    : 'border-separator',
                )}
                data-testid="tag-cover-dropzone"
                {...dropProps}
              >
                <div
                  className="
                    flex aspect-4/3 w-28 shrink-0 items-center justify-center overflow-hidden
                    rounded-xl border border-border/70 bg-surface
                  "
                >
                  {previewCoverUrl !== null ? (
                    <img
                      alt={name.trim() || '标签封面预览'}
                      className="size-full object-cover"
                      src={previewCoverUrl}
                    />
                  ) : (
                    <ImageOff
                      aria-hidden="true"
                      className="size-5 text-muted/60"
                      strokeWidth={1.5}
                    />
                  )}
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-xs/relaxed text-muted">
                    封面仅在点击保存后才直传对象存储，支持点击选择或拖拽图片到此（WebP / PNG / JPG /
                    AVIF，原图 50MB 以内，压缩后 10MB 以内）。
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      accept={ADMIN_ASSET_ACCEPT}
                      aria-label="选择标签封面"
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
                      {previewCoverUrl !== null ? '更换封面' : '选择封面'}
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
                        撤销新封面
                      </Button>
                    ) : existingCoverUrl !== null ? (
                      media.state.kind === 'cleared' ? (
                        <Button
                          isDisabled={isSubmitting}
                          size="sm"
                          type="button"
                          variant="tertiary"
                          onPress={media.reset}
                        >
                          <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                          撤销移除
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
                          移除封面
                        </Button>
                      )
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            <MediaUploadProgress
              ariaLabel={media.presetConfig.uploadProgressAriaLabel}
              label={media.presetConfig.uploadProgressLabel}
              progress={uploadProgress}
            />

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
              ) : isEditing ? (
                '保存修改'
              ) : (
                '创建标签'
              )
            }
          </Button>
        </Modal.Footer>
      </form>

      <CoverCropDialog {...media.cropDialogProps} />
    </>
  );
};

export const TagFormDialog = ({
  open,
  editingTag,
  defaultKind = 'Genre',
  onOpenChange,
}: TagFormDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cropOpenSession, setCropOpenSession] = useState<number | null>(null);
  const openSession = useDialogOpenSession(open);
  const isCropOpen = open && cropOpenSession === openSession;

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
      isOpen={open}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="md">
        <Modal.Dialog className="sm:max-w-125">
          <TagFormBody
            key={`${openSession}-${editingTag?.id ?? defaultKind}`}
            defaultKind={defaultKind}
            editingTag={editingTag}
            isSubmitting={isSubmitting}
            onClose={() => onOpenChange(false)}
            onCropOpenChange={(cropOpen) => setCropOpenSession(cropOpen ? openSession : null)}
            onSubmittingChange={setIsSubmitting}
          />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
