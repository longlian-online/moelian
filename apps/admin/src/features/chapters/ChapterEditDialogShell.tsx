import { Button, Modal } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Info, RotateCw } from 'lucide-react';
import { Fragment, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { ErrorState } from '@/components/ErrorState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { useDelayedPending } from '@/hooks/useDelayedPending';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { orpc } from '@/lib/orpc/client';
import { cn } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import type { AdminChapterPreviewOutput } from '@moelian/contracts/admin';
import { PublishStatus } from '@moelian/contracts/common';

import { resolveChapterErrorMessage } from './chapter-guards';

export interface ChapterEditTarget {
  id: number;
  title: string;
  status: PublishStatus;
}

export type ChapterSubmitErrorState =
  | { kind: 'conflict'; message: string }
  | { kind: 'error'; message: string }
  | null;

export const PublishedChapterNotice = ({ contentNoun }: { contentNoun: string }) => (
  <div
    className="
      flex items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft/45 px-3.5 py-2.5
      text-xs text-accent-soft-foreground
    "
  >
    <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
    <span>当前章节已发布上线，保存后读者端将即时呈现最新{contentNoun}。</span>
  </div>
);

export const ChapterSubmitErrorBanner = ({
  error,
  reloadLabel,
  onReloadLatest,
}: {
  error: ChapterSubmitErrorState;
  reloadLabel: string;
  onReloadLatest: () => void;
}) => {
  if (error === null) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      <FormAlertBanner message={error.message} />
      {error.kind === 'conflict' ? (
        <div className="flex justify-end">
          <Button size="sm" type="button" variant="secondary" onPress={onReloadLatest}>
            <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            {reloadLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
};

interface ChapterEditDialogRenderContext<TPreview> {
  chapter: ChapterEditTarget;
  preview: TPreview;
  formKey: string;
  dirtyFormKeyRef: RefObject<string | null>;
  onRequestClose: () => void;
  onForceClose: () => void;
  onReloadLatest: () => void;
}

export interface ChapterEditDialogShellProps<TPreview> {
  chapter: ChapterEditTarget | null;
  isOpen: boolean;
  isBusy: boolean;
  isOverlayOpen?: boolean;
  dialogTestId: string;
  dialogClassName: string;
  loadingBodyClassName?: string;
  icon: ReactNode;
  titlePrefix: string;
  contentNoun: string;
  saveButtonLabel: string;
  errorTitle: string;
  errorFallbackMessage: string;
  discardConfirm: {
    title: string;
    description: string;
    cancelLabel: string;
  };
  extractPreview: (data: AdminChapterPreviewOutput) => TPreview | null;
  getPreviewVersion?: (preview: TPreview) => string | number;
  renderSkeleton: (showSkeleton: boolean) => ReactNode;
  renderEditor: (context: ChapterEditDialogRenderContext<TPreview>) => ReactNode;
  onOpenChange: (open: boolean) => void;
}

export const ChapterEditDialogShell = <TPreview,>({
  chapter,
  isOpen,
  isBusy,
  isOverlayOpen = false,
  dialogTestId,
  dialogClassName,
  loadingBodyClassName,
  icon,
  titlePrefix,
  contentNoun,
  saveButtonLabel,
  errorTitle,
  errorFallbackMessage,
  discardConfirm,
  extractPreview,
  getPreviewVersion,
  renderSkeleton,
  renderEditor,
  onOpenChange,
}: ChapterEditDialogShellProps<TPreview>) => {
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

  const preview = previewQuery.data !== undefined ? extractPreview(previewQuery.data) : null;
  // 关闭退场期间保持已渲染的编辑视图，避免保存时失效缓存触发的 isFetching 闪回骨架。
  const isLoadingPreview =
    preview === null
      ? previewQuery.isPending || previewQuery.isFetching
      : effectiveOpen && previewQuery.isFetching;
  const showPreviewSkeleton = useDelayedPending(
    isLoadingPreview,
    chapter !== null ? `${openSession}-${chapter.id}` : null,
  );
  const previewVersion =
    preview !== null && getPreviewVersion !== undefined ? `-${getPreviewVersion(preview)}` : '';
  const activeFormKey =
    chapter !== null && preview !== null
      ? `${openSession}-${chapter.id}${previewVersion}-${previewQuery.dataUpdatedAt}`
      : '';

  const forceClose = (): void => {
    dirtyFormKeyRef.current = null;
    onOpenChange(false);
  };

  const requestClose = async (): Promise<void> => {
    if (isBusy) {
      return;
    }
    if (activeFormKey.length > 0 && dirtyFormKeyRef.current === activeFormKey) {
      const confirmed = await confirm({
        title: discardConfirm.title,
        description: discardConfirm.description,
        confirmLabel: '放弃修改',
        cancelLabel: discardConfirm.cancelLabel,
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
      isDismissable={!isBusy && !isOverlayOpen}
      isKeyboardDismissDisabled={isBusy || isOverlayOpen}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          void requestClose();
        }
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog className={dialogClassName} data-testid={dialogTestId}>
          <Modal.CloseTrigger isDisabled={isBusy} />
          <Modal.Header className="flex flex-row items-center gap-3 border-b border-separator pb-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 pr-8">
              <Modal.Icon className="shrink-0 bg-accent-soft text-accent-soft-foreground">
                {icon}
              </Modal.Icon>
              <Modal.Heading className="truncate">
                {titlePrefix}
                {chapter !== null ? ` · ${chapter.title}` : ''}
              </Modal.Heading>
            </div>
          </Modal.Header>

          {isLoadingPreview ? (
            <>
              <Modal.Body className={cn('studio-scrollbar py-4', loadingBodyClassName)}>
                <div className="flex flex-col gap-4">
                  {chapter?.status === PublishStatus.Published ? (
                    <PublishedChapterNotice contentNoun={contentNoun} />
                  ) : null}
                  {renderSkeleton(showPreviewSkeleton)}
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
                  {saveButtonLabel}
                </Button>
              </Modal.Footer>
            </>
          ) : previewQuery.isError ? (
            <Modal.Body className="py-4">
              <ErrorState
                compact
                description={resolveChapterErrorMessage(previewQuery.error, errorFallbackMessage)}
                title={errorTitle}
                onRetry={() => void previewQuery.refetch()}
              />
            </Modal.Body>
          ) : chapter !== null && preview !== null ? (
            <Fragment key={activeFormKey}>
              {renderEditor({
                chapter,
                preview,
                formKey: activeFormKey,
                dirtyFormKeyRef,
                onRequestClose: () => void requestClose(),
                onForceClose: forceClose,
                onReloadLatest: () => void previewQuery.refetch(),
              })}
            </Fragment>
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
