import { Button, Drawer, Spinner, toast } from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { BookPlus } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { useWorkFormSubmission } from '@/features/works/useWorkFormSubmission';
import { toWorkCreateBody } from '@/features/works/work-form.schema';
import type { WorkFormValues } from '@/features/works/work-form.schema';
import { WorkCoverWorkbench } from '@/features/works/WorkCoverWorkbench';
import {
  resolveFirstFormError,
  useWorkForm,
  WorkFormFields,
} from '@/features/works/WorkFormFields';
import { orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useDialogOpenSession } from '@/lib/ui-hooks';
import type { ContentType, SuggestedWorkMeta } from '@moelian/contracts/common';

import {
  bindStagingUnitsToWork,
  buildPrefilledWorkFormValues,
  invalidateStagingCaches,
} from './staging-helpers';
import type { StagingBindTarget } from './staging-helpers';
import type { BoundWorkSummary } from './WorkClaimPanel';

export interface QuickCreateWorkRequest {
  readonly contentType: ContentType;
  readonly suggestedMeta?: SuggestedWorkMeta | null;
  readonly targetUnits: ReadonlyArray<StagingBindTarget>;
}

export interface QuickCreateWorkDrawerProps {
  readonly request: QuickCreateWorkRequest | null;
  readonly onClose: () => void;
  readonly onCreatedAndBound: (work: BoundWorkSummary) => void;
}

interface QuickCreateWorkFormProps {
  readonly request: QuickCreateWorkRequest;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
  readonly onCreatedAndBound: (work: BoundWorkSummary) => void;
}

const QuickCreateWorkForm = ({
  request,
  onSubmittingChange,
  onClose,
  onCreatedAndBound,
}: QuickCreateWorkFormProps) => {
  const submission = useWorkFormSubmission();
  const defaultValues = buildPrefilledWorkFormValues(request.contentType, request.suggestedMeta);

  const handleSubmit = async (values: WorkFormValues): Promise<void> => {
    onSubmittingChange(true);
    await submission.executeSubmit({
      values,
      initialCoverId: undefined,
      fallbackErrorMessage: '就地建书失败，请稍后重试',
      submitRequest: (nextValues, coverId) =>
        orpcClient.admin.works.create({ body: toWorkCreateBody(nextValues, coverId) }),
      onSuccess: async (created, submittedValues) => {
        const createdTitle = submittedValues.title.trim();
        const bindResult =
          request.targetUnits.length > 0
            ? await bindStagingUnitsToWork(request.targetUnits, created.id)
            : { successCount: 0, failedCount: 0, firstError: null, sessionInvalidated: false };

        if (bindResult.sessionInvalidated) {
          onSubmittingChange(false);
          return;
        }

        void queryClient.invalidateQueries({ queryKey: orpc.admin.works.key() });
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        invalidateStagingCaches(queryClient, created.id);

        if (bindResult.failedCount > 0) {
          toast.warning(
            `已新建《${createdTitle}》并绑定 ${bindResult.successCount} / ${request.targetUnits.length} 话，其余话请刷新后手动绑定`,
          );
        } else if (bindResult.successCount > 0) {
          toast.success(`已新建《${createdTitle}》并自动绑定 ${bindResult.successCount} 话暂存稿`);
        } else {
          toast.success(`已新建《${createdTitle}》`);
        }

        onSubmittingChange(false);
        onCreatedAndBound({ id: created.id, title: createdTitle });
        onClose();
      },
    });
    onSubmittingChange(false);
  };

  const form = useWorkForm({
    defaultValues,
    mode: 'create',
    onSubmit: handleSubmit,
  });

  const formValues = useSelector(form.store, (state) => state.values);
  const formErrors = useSelector(form.store, (state) => state.errors);
  const bannerError = submission.formError ?? resolveFirstFormError(formErrors);
  const formId = 'staging-quick-create-work-form';

  return (
    <>
      <Drawer.Header className="flex flex-row items-center justify-between border-b border-separator px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="
              flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft
              text-accent-soft-foreground
            "
          >
            <BookPlus aria-hidden="true" className="size-4" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <Drawer.Heading className="truncate text-base font-semibold text-foreground">
              就地新建作品并自动绑定
            </Drawer.Heading>
            {request.targetUnits.length > 0 ? (
              <p className="text-xs text-muted tabular-nums">
                创建成功后自动绑定当前 {request.targetUnits.length} 话暂存稿
              </p>
            ) : null}
          </div>
        </div>
        <Drawer.CloseTrigger className="static" isDisabled={submission.isSubmitting} />
      </Drawer.Header>

      <Drawer.Body className="studio-scrollbar p-5">
        <div className="flex flex-col gap-5">
          <div className="rounded-2xl border border-separator bg-surface-secondary/30 p-4">
            <WorkCoverWorkbench
              {...submission.coverWorkbenchBindings}
              author={formValues.author}
              isSubmitting={submission.isSubmitting}
              submitActionLabel="创建"
              title={formValues.title}
            />
          </div>

          <form
            className="flex flex-col gap-5"
            id={formId}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <WorkFormFields
              contentTypeLocked
              contentTypeLockedHint="已按暂存内容锁定作品类型"
              form={form}
              isSubmitting={submission.isSubmitting}
              titleServerError={submission.titleServerError}
              onClearServerError={submission.clearServerErrors}
            />
            {bannerError !== null ? <FormAlertBanner message={bannerError} /> : null}
          </form>
        </div>
      </Drawer.Body>

      <Drawer.Footer className="flex flex-row items-center justify-end gap-2 border-t border-separator px-5 py-3">
        <Button
          isDisabled={submission.isSubmitting && !submission.isUploadingCover}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={() => {
            if (submission.abortUpload()) {
              return;
            }
            onClose();
          }}
        >
          {submission.isUploadingCover ? '取消上传' : '取消'}
        </Button>
        <Button
          form={formId}
          isPending={submission.isSubmitting}
          size="sm"
          type="submit"
          variant="primary"
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>{submission.isUploadingCover ? '上传封面中…' : '建书并绑定中…'}</span>
              </>
            ) : (
              '创建作品并绑定'
            )
          }
        </Button>
      </Drawer.Footer>
    </>
  );
};

export const QuickCreateWorkDrawer = ({
  request,
  onClose,
  onCreatedAndBound,
}: QuickCreateWorkDrawerProps) => {
  const [cachedRequest, setCachedRequest] = useState<QuickCreateWorkRequest | null>(request);
  const [submittingSession, setSubmittingSession] = useState<number | null>(null);
  if (request !== null && request !== cachedRequest) {
    setCachedRequest(request);
  }

  const isOpen = request !== null;
  const openSession = useDialogOpenSession(isOpen);
  const displayRequest = request ?? cachedRequest;
  const isSubmitting = isOpen && submittingSession === openSession;

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen && !isSubmitting) {
      onClose();
    }
  };

  return (
    <Drawer.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={isOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Drawer.Content placement="right">
        <Drawer.Dialog
          className="flex h-dvh w-full max-w-2xl flex-col bg-surface p-0"
          data-testid="quick-create-work-drawer"
        >
          {displayRequest !== null ? (
            <QuickCreateWorkForm
              key={openSession}
              request={displayRequest}
              onClose={onClose}
              onCreatedAndBound={onCreatedAndBound}
              onSubmittingChange={(submitting) =>
                setSubmittingSession((prev) =>
                  submitting ? openSession : prev === openSession ? null : prev,
                )
              }
            />
          ) : null}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
