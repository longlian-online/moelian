import { Button, FieldError, Input, Label, Modal, Spinner, TextField, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { PenLine } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useDialogOpenSession } from '@/lib/ui-hooks';
import { AdminChapterUpdateBodySchema } from '@moelian/contracts/admin';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { resolveChapterErrorMessage } from './chapter-guards';

const CHAPTER_TITLE_CONFLICT_CODE: AppErrorCode = 'CHAPTER_TITLE_CONFLICT';
const CHAPTER_UPLOADING_CODE: AppErrorCode = 'CHAPTER_UPLOADING';

export interface ChapterRenameTarget {
  readonly id: number;
  readonly title: string;
}

export interface ChapterRenameDialogProps {
  readonly workId: number;
  readonly target: ChapterRenameTarget | null;
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRenamed?: (chapterId: number, nextTitle: string) => void;
}

interface ChapterRenameFormProps {
  readonly workId: number;
  readonly target: ChapterRenameTarget;
  readonly isSubmitting: boolean;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
  readonly onRenamed?: (chapterId: number, nextTitle: string) => void;
}

const ChapterRenameForm = ({
  workId,
  target,
  isSubmitting,
  onSubmittingChange,
  onClose,
  onRenamed,
}: ChapterRenameFormProps) => {
  const [title, setTitle] = useState(target.title);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleTitleChange = (nextValue: string): void => {
    setTitle(nextValue);
    if (titleError !== null) {
      setTitleError(null);
    }
    if (formError !== null) {
      setFormError(null);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }
    const parsed = AdminChapterUpdateBodySchema.safeParse({ title });
    if (!parsed.success) {
      setTitleError(parsed.error.issues[0]?.message ?? '请输入有效的章节标题');
      return;
    }

    if (parsed.data.title === target.title.trim()) {
      onClose();
      return;
    }

    setTitleError(null);
    setFormError(null);
    onSubmittingChange(true);

    const { error } = await safe(
      orpcClient.admin.chapters.update({
        params: { id: target.id },
        body: { title: parsed.data.title },
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      const code = extractOrpcErrorCode(error);
      const message = resolveChapterErrorMessage(error, '修改章节标题失败，请稍后重试');
      if (code === CHAPTER_TITLE_CONFLICT_CODE) {
        setTitleError(message);
        return;
      }
      if (code === CHAPTER_UPLOADING_CODE) {
        setFormError(message);
        toast.warning(message);
        return;
      }
      setFormError(message);
      return;
    }

    void queryClient.invalidateQueries({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId } } }),
    });
    onRenamed?.(target.id, parsed.data.title);
    toast.success(`章节已重命名为「${parsed.data.title}」`);
    onClose();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <PenLine aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>重命名章节</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="flex flex-col gap-4 py-4">
        <TextField
          fullWidth
          isDisabled={isSubmitting}
          isInvalid={titleError !== null}
          name="title"
          value={title}
          onChange={handleTitleChange}
        >
          <Label>章节标题</Label>
          <Input placeholder="请输入章节标题（1 至 128 个字符）" variant="secondary" />
          {titleError !== null ? <FieldError>{titleError}</FieldError> : null}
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
              '保存标题'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const ChapterRenameDialog = ({
  workId,
  target,
  isOpen,
  onOpenChange,
  onRenamed,
}: ChapterRenameDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const effectiveOpen = isOpen && target !== null;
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
        <Modal.Dialog className="sm:max-w-[420px]">
          {target !== null ? (
            <ChapterRenameForm
              key={`${openSession}-${target.id}`}
              isSubmitting={isSubmitting}
              target={target}
              workId={workId}
              onClose={() => onOpenChange(false)}
              onRenamed={onRenamed}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
