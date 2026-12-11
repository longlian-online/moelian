import { Button, Modal, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { FilePenLine } from 'lucide-react';
import { useState } from 'react';
import type { RefObject } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode } from '@/lib/orpc/error';
import { invalidateWorkChapterCaches } from '@/lib/query-keys';
import type { AdminChapterPreviewNovelBlock } from '@moelian/contracts/admin';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { resolveChapterErrorMessage } from '../chapter-guards';
import {
  ChapterEditDialogShell,
  ChapterSubmitErrorBanner,
  PublishedChapterNotice,
} from '../ChapterEditDialogShell';
import type { ChapterEditTarget, ChapterSubmitErrorState } from '../ChapterEditDialogShell';
import {
  areEditableBlocksEqual,
  buildEditableBlocksFromPreview,
  validateEditableNovelBlocks,
} from './novel-blocks';
import type { NovelEditableBlock } from './novel-blocks';
import { NovelBlockEditor } from './NovelBlockEditor';
import { NovelEditorSkeleton } from './NovelEditorSkeleton';

const UPLOAD_STATE_CONFLICT_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';

export interface NovelChapterEditDialogProps {
  workId: number;
  chapter: ChapterEditTarget | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

interface NovelChapterEditFormProps {
  workId: number;
  chapter: ChapterEditTarget;
  previewBlocks: Array<AdminChapterPreviewNovelBlock>;
  keyPrefix: string;
  isSubmitting: boolean;
  dirtyFormKeyRef: RefObject<string | null>;
  onSubmittingChange: (submitting: boolean) => void;
  onRequestClose: () => void;
  onForceClose: () => void;
  onReloadLatest: () => void;
}

const NovelChapterEditForm = ({
  workId,
  chapter,
  previewBlocks,
  keyPrefix,
  isSubmitting,
  dirtyFormKeyRef,
  onSubmittingChange,
  onRequestClose,
  onForceClose,
  onReloadLatest,
}: NovelChapterEditFormProps) => {
  const queryClient = useQueryClient();
  const [initialBuild] = useState(() => buildEditableBlocksFromPreview(previewBlocks, keyPrefix));
  const [blocks, setBlocks] = useState<Array<NovelEditableBlock>>(() => initialBuild.items);
  const [submitError, setSubmitError] = useState<ChapterSubmitErrorState>(null);

  const isDirty = !areEditableBlocksEqual(blocks, initialBuild.items);
  const hasUnresolvedImages = initialBuild.unresolvedImageCount > 0;
  const isConflict = submitError?.kind === 'conflict';

  const handleBlocksChange = (nextBlocks: Array<NovelEditableBlock>): void => {
    setBlocks(nextBlocks);
    if (submitError?.kind === 'error') {
      setSubmitError(null);
    }
    dirtyFormKeyRef.current = !areEditableBlocksEqual(nextBlocks, initialBuild.items)
      ? keyPrefix
      : null;
  };

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting || hasUnresolvedImages || isConflict) {
      return;
    }
    if (!isDirty) {
      onForceClose();
      return;
    }
    const validation = validateEditableNovelBlocks(blocks);
    if (!validation.ok) {
      setSubmitError({ kind: 'error', message: validation.message });
      return;
    }

    setSubmitError(null);
    onSubmittingChange(true);

    const { data, error } = await safe(
      orpcClient.admin.chapters.updateNovelIndex({
        params: { id: chapter.id },
        body: { blocks: validation.blocks },
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        dirtyFormKeyRef.current = null;
        onForceClose();
        return;
      }
      if (extractOrpcErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
        setSubmitError({
          kind: 'conflict',
          message: '章节正文已被其他操作更新，请重新加载后再编辑',
        });
        return;
      }
      setSubmitError({
        kind: 'error',
        message: resolveChapterErrorMessage(error, '保存正文失败，请稍后重试'),
      });
      return;
    }

    dirtyFormKeyRef.current = null;
    invalidateWorkChapterCaches(queryClient, workId, chapter.id);
    toast.success(`正文已保存（共 ${data.wordCount.toLocaleString('zh-CN')} 字）`);
    onForceClose();
  };

  return (
    <>
      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          {chapter.status === PublishStatus.Published ? (
            <PublishedChapterNotice contentNoun="正文" />
          ) : null}

          {hasUnresolvedImages ? (
            <FormAlertBanner
              message={`检测到 ${initialBuild.unresolvedImageCount} 张存量插图缺少有效标识，为防止破坏插图链接已禁用在线保存，请使用「替换内容」更新章节。`}
            />
          ) : null}

          <NovelBlockEditor
            isDirty={isDirty}
            isDisabled={isSubmitting || hasUnresolvedImages || isConflict}
            items={blocks}
            onChange={handleBlocksChange}
          />

          <ChapterSubmitErrorBanner
            error={submitError}
            reloadLabel="重新加载最新正文"
            onReloadLatest={onReloadLatest}
          />
        </div>
      </Modal.Body>

      <Modal.Footer className="border-t border-separator pt-3">
        <Button
          isDisabled={isSubmitting}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={onRequestClose}
        >
          取消
        </Button>
        <Button
          isDisabled={hasUnresolvedImages || isConflict}
          isPending={isSubmitting}
          size="sm"
          type="button"
          variant="primary"
          onPress={() => void handleSubmit()}
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>保存中…</span>
              </>
            ) : (
              '保存正文'
            )
          }
        </Button>
      </Modal.Footer>
    </>
  );
};

export const NovelChapterEditDialog = ({
  workId,
  chapter,
  isOpen,
  onOpenChange,
}: NovelChapterEditDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);

  return (
    <ChapterEditDialogShell
      chapter={chapter}
      contentNoun="正文"
      dialogClassName="
        flex max-h-[88dvh] flex-col
        sm:max-w-195
      "
      dialogTestId="novel-chapter-edit-dialog"
      discardConfirm={{
        title: '放弃未保存的正文修改？',
        description: '当前正文仍有未保存的编辑内容，关闭后将丢失本次修改。',
        cancelLabel: '继续编辑',
      }}
      errorFallbackMessage="加载小说正文失败，请稍后重试"
      errorTitle="无法加载正文内容"
      extractPreview={(data) => (data.contentType === ContentType.Novel ? data : null)}
      icon={<FilePenLine aria-hidden="true" className="size-4" strokeWidth={1.75} />}
      isBusy={isSubmitting}
      isOpen={isOpen}
      renderEditor={({
        chapter: activeChapter,
        preview,
        formKey,
        dirtyFormKeyRef,
        onRequestClose,
        onForceClose,
        onReloadLatest,
      }) => (
        <NovelChapterEditForm
          chapter={activeChapter}
          dirtyFormKeyRef={dirtyFormKeyRef}
          isSubmitting={isSubmitting}
          keyPrefix={formKey}
          previewBlocks={preview.blocks}
          workId={workId}
          onForceClose={onForceClose}
          onReloadLatest={onReloadLatest}
          onRequestClose={onRequestClose}
          onSubmittingChange={setIsSubmitting}
        />
      )}
      renderSkeleton={(showSkeleton) => (
        <NovelEditorSkeleton paragraphCount={3} showSkeleton={showSkeleton} />
      )}
      saveButtonLabel="保存正文"
      titlePrefix="编辑正文"
      onOpenChange={onOpenChange}
    />
  );
};
