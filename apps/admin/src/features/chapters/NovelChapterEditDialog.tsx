import { Button, Modal, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { FilePenLine, Info, RotateCw } from 'lucide-react';
import { useRef, useState } from 'react';
import type { RefObject } from 'react';

import { ErrorState } from '@/components/ErrorState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useDelayedPending, useDialogOpenSession } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import type { AdminChapterPreviewNovelBlock } from '@moelian/contracts/admin';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { resolveChapterErrorMessage } from './chapter-guards';
import {
  areEditableBlocksEqual,
  buildEditableBlocksFromPreview,
  NovelBlockEditor,
  validateEditableNovelBlocks,
} from './NovelBlockEditor';
import type { NovelEditableBlock } from './NovelBlockEditor';
import { NovelEditorSkeleton } from './NovelEditorSkeleton';

const UPLOAD_STATE_CONFLICT_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';

const PublishedChapterNotice = () => (
  <div
    className="
      flex items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft/45 px-3.5 py-2.5
      text-xs text-accent-soft-foreground
    "
  >
    <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
    <span>当前章节已发布上线，保存后读者端将即时呈现最新正文。</span>
  </div>
);

export interface NovelChapterEditTarget {
  readonly id: number;
  readonly title: string;
  readonly status: PublishStatus;
}

export interface NovelChapterEditDialogProps {
  readonly workId: number;
  readonly chapter: NovelChapterEditTarget | null;
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type SubmitErrorState =
  | { readonly kind: 'conflict'; readonly message: string }
  | { readonly kind: 'error'; readonly message: string }
  | null;

interface NovelChapterEditFormProps {
  readonly workId: number;
  readonly chapter: NovelChapterEditTarget;
  readonly previewBlocks: ReadonlyArray<AdminChapterPreviewNovelBlock>;
  readonly keyPrefix: string;
  readonly isSubmitting: boolean;
  readonly dirtyFormKeyRef: RefObject<string | null>;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onRequestClose: () => void;
  readonly onForceClose: () => void;
  readonly onReloadLatest: () => void;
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
  const [initialBuild] = useState(() => buildEditableBlocksFromPreview(previewBlocks, keyPrefix));
  const [blocks, setBlocks] = useState<ReadonlyArray<NovelEditableBlock>>(() => initialBuild.items);
  const [submitError, setSubmitError] = useState<SubmitErrorState>(null);

  const isDirty = !areEditableBlocksEqual(blocks, initialBuild.items);
  const hasUnresolvedImages = initialBuild.unresolvedImageCount > 0;
  const isConflict = submitError?.kind === 'conflict';

  const handleBlocksChange = (nextBlocks: ReadonlyArray<NovelEditableBlock>): void => {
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
    invalidateWorkChapterCaches(queryClient, workId);
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.chapters.preview.key({ input: { params: { id: chapter.id } } }),
    });
    toast.success(`正文已保存（共 ${data.wordCount.toLocaleString('zh-CN')} 字）`);
    onForceClose();
  };

  return (
    <>
      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          {chapter.status === PublishStatus.Published ? <PublishedChapterNotice /> : null}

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

          {submitError !== null ? (
            <div className="flex flex-col gap-2">
              <FormAlertBanner message={submitError.message} />
              {submitError.kind === 'conflict' ? (
                <div className="flex justify-end">
                  <Button size="sm" type="button" variant="secondary" onPress={onReloadLatest}>
                    <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    重新加载最新正文
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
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
  const dirtyFormKeyRef = useRef<string | null>(null);

  const effectiveOpen = isOpen && chapter !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

  const previewQuery = useQuery({
    ...orpc.admin.chapters.preview.queryOptions({
      input: { params: { id: chapter?.id ?? 1 } },
    }),
    enabled: effectiveOpen,
    staleTime: 0,
    refetchOnReconnect: false,
  });

  const novelPreview =
    previewQuery.data !== undefined && previewQuery.data.contentType === ContentType.Novel
      ? previewQuery.data
      : null;

  const isLoadingPreview = previewQuery.isPending || previewQuery.isFetching;
  const showPreviewSkeleton = useDelayedPending(
    isLoadingPreview,
    chapter !== null ? `${openSession}-${chapter.id}` : null,
  );
  const activeFormKey =
    chapter !== null && novelPreview !== null
      ? `${openSession}-${chapter.id}-${previewQuery.dataUpdatedAt}`
      : '';

  const forceClose = (): void => {
    dirtyFormKeyRef.current = null;
    onOpenChange(false);
  };

  const requestClose = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }
    if (activeFormKey.length > 0 && dirtyFormKeyRef.current === activeFormKey) {
      const confirmed = await confirm({
        title: '放弃未保存的正文修改？',
        description: '当前正文仍有未保存的编辑内容，关闭后将丢失本次修改。',
        confirmLabel: '放弃修改',
        cancelLabel: '继续编辑',
        tone: 'warning',
      });
      if (!confirmed) {
        return;
      }
    }
    forceClose();
  };

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          void requestClose();
        }
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[88dvh] flex-col
            sm:max-w-195
          "
          data-testid="novel-chapter-edit-dialog"
        >
          <Modal.CloseTrigger isDisabled={isSubmitting} />
          <Modal.Header className="flex items-start gap-3 border-b border-separator pb-3">
            <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
              <FilePenLine aria-hidden="true" className="size-4" strokeWidth={1.75} />
            </Modal.Icon>
            <div className="min-w-0 flex-1">
              <Modal.Heading className="truncate">
                编辑正文{chapter !== null ? ` · ${chapter.title}` : ''}
              </Modal.Heading>
            </div>
          </Modal.Header>

          {isLoadingPreview ? (
            <>
              <Modal.Body className="studio-scrollbar py-4">
                <div className="flex flex-col gap-4">
                  {chapter?.status === PublishStatus.Published ? <PublishedChapterNotice /> : null}
                  <NovelEditorSkeleton paragraphCount={3} showSkeleton={showPreviewSkeleton} />
                </div>
              </Modal.Body>
              <Modal.Footer className="border-t border-separator pt-3">
                <Button
                  size="sm"
                  type="button"
                  variant="tertiary"
                  onPress={() => void requestClose()}
                >
                  取消
                </Button>
                <Button isDisabled size="sm" type="button" variant="primary">
                  保存正文
                </Button>
              </Modal.Footer>
            </>
          ) : previewQuery.isError ? (
            <Modal.Body className="py-4">
              <ErrorState
                compact
                description={resolveChapterErrorMessage(
                  previewQuery.error,
                  '加载小说正文失败，请稍后重试',
                )}
                title="无法加载正文内容"
                onRetry={() => void previewQuery.refetch()}
              />
            </Modal.Body>
          ) : chapter !== null && novelPreview !== null ? (
            <NovelChapterEditForm
              key={activeFormKey}
              chapter={chapter}
              dirtyFormKeyRef={dirtyFormKeyRef}
              isSubmitting={isSubmitting}
              keyPrefix={activeFormKey}
              previewBlocks={novelPreview.blocks}
              workId={workId}
              onForceClose={forceClose}
              onReloadLatest={() => void previewQuery.refetch()}
              onRequestClose={() => void requestClose()}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
