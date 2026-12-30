import { Button, Card, Spinner, toast } from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ClipboardPaste } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { useDirtyLeaveBlocker } from '@/hooks/useDirtyLeaveBlocker';
import { orpc, orpcClient } from '@/lib/orpc/client';

import { useWorkForm } from './hooks/useWorkForm';
import type { WorkFormApi } from './hooks/useWorkForm';
import { useWorkFormSubmission } from './hooks/useWorkFormSubmission';
import {
  areWorkFormValuesEqual,
  DEFAULT_CREATE_WORK_VALUES,
  resolveFirstFormError,
  toWorkCreateBody,
} from './work-form.schema';
import type { WorkFormValues } from './work-form.schema';
import type { QuickFillApplyPlan, QuickFillFieldKey, QuickFillPatch } from './work-quick-fill';
import { WorkCoverWorkbench } from './WorkCoverWorkbench';
import { WorkFormFields } from './WorkFormFields';
import { WorkQuickFillDialog } from './WorkQuickFillDialog';

const applyQuickFillPatch = (form: WorkFormApi, patch: QuickFillPatch): void => {
  if (patch.contentType !== undefined) {
    form.setFieldValue('contentType', patch.contentType);
  }
  if (patch.lengthType !== undefined) {
    form.setFieldValue('lengthType', patch.lengthType);
  }
  if (patch.serialStatus !== undefined) {
    form.setFieldValue('serialStatus', patch.serialStatus);
  }
  if (patch.title !== undefined) {
    form.setFieldValue('title', patch.title);
  }
  if (patch.author !== undefined) {
    form.setFieldValue('author', patch.author);
  }
  if (patch.group !== undefined) {
    form.setFieldValue('group', patch.group);
  }
  if (patch.description !== undefined) {
    form.setFieldValue('description', patch.description);
  }
  if (patch.endingTagId !== undefined) {
    form.setFieldValue('endingTagId', patch.endingTagId);
  }
  if (patch.genreTagIds !== undefined) {
    form.setFieldValue('genreTagIds', patch.genreTagIds);
  }
};

export const WorkCreatePage = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: '/works/new' });
  const submission = useWorkFormSubmission();
  const allowNextNavigationRef = useRef<() => void>(() => undefined);
  const [quickFillOpen, setQuickFillOpen] = useState(false);
  const [manuallyEditedFields, setManuallyEditedFields] = useState<Set<QuickFillFieldKey>>(
    () => new Set(),
  );

  const handleCreateSubmit = async (values: WorkFormValues): Promise<void> => {
    await submission.executeSubmit({
      values,
      initialCoverId: undefined,
      fallbackErrorMessage: '创建作品失败，请稍后重试',
      submitRequest: (nextValues, coverId) =>
        orpcClient.admin.works.create({ body: toWorkCreateBody(nextValues, coverId) }),
      onSuccess: (created) => {
        allowNextNavigationRef.current();
        void queryClient.invalidateQueries({ queryKey: orpc.admin.works.key() });
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        toast.success('新书已入库', {
          description: '现在上传第一章，完成后即可上架作品。',
        });
        void navigate({
          to: '/works/$workId',
          params: { workId: String(created.id) },
        });
      },
    });
  };

  const form = useWorkForm({
    defaultValues: DEFAULT_CREATE_WORK_VALUES,
    mode: 'create',
    onSubmit: handleCreateSubmit,
  });

  const formValues = useSelector(form.store, (state) => state.values);
  const formErrors = useSelector(form.store, (state) => state.errors);
  const bannerError = submission.formError ?? resolveFirstFormError(formErrors);

  const isDirty =
    !areWorkFormValuesEqual(formValues, DEFAULT_CREATE_WORK_VALUES) ||
    submission.pendingCover.kind !== 'unchanged';

  const { allowNextNavigation } = useDirtyLeaveBlocker({
    isDirty,
    disabled: submission.isSubmitting,
  });

  useEffect(() => {
    allowNextNavigationRef.current = allowNextNavigation;
  });

  const handleFieldManualChange = (field: QuickFillFieldKey): void => {
    setManuallyEditedFields((prev) => {
      if (prev.has(field)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const handleApplyQuickFill = (plan: QuickFillApplyPlan): void => {
    applyQuickFillPatch(form, plan.patch);
    submission.clearServerErrors();

    const overwrittenFields = plan.items
      .filter((item) => item.action === 'overwrite')
      .map((item) => item.entry.field);
    if (overwrittenFields.length > 0) {
      setManuallyEditedFields((prev) => {
        const next = new Set(prev);
        for (const field of overwrittenFields) {
          next.delete(field);
        }
        return next;
      });
    }

    const descriptionParts: Array<string> = [];
    if (plan.skippedCount > 0) {
      descriptionParts.push(`已保留 ${plan.skippedCount} 个手动修改字段`);
    }
    if (plan.errorCount > 0) {
      descriptionParts.push(`已跳过 ${plan.errorCount} 个格式有误字段`);
    }
    toast.success(`已一键填充 ${plan.appliedCount} 个字段`, {
      description: descriptionParts.length > 0 ? descriptionParts.join('，') : undefined,
    });
  };

  const formId = 'work-create-form';

  return (
    <WorkspaceShell
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <Button
            isDisabled={submission.isSubmitting && !submission.isUploadingCover}
            size="sm"
            type="button"
            variant="tertiary"
            onPress={() => {
              if (submission.abortUpload()) {
                return;
              }
              void navigate({ to: '/works' });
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
                  <span>{submission.isUploadingCover ? '上传封面中…' : '入库中…'}</span>
                </>
              ) : (
                '创建作品'
              )
            }
          </Button>
        </div>
      }
      maxWidth="6xl"
    >
      <div
        className="
          grid grid-cols-1 items-start gap-6
          lg:grid-cols-[290px_minmax(0,1fr)]
        "
      >
        <Card
          className="
            border border-border/80 bg-surface p-5
            lg:sticky lg:top-0
          "
        >
          <WorkCoverWorkbench
            {...submission.coverWorkbenchBindings}
            author={formValues.author}
            isSubmitting={submission.isSubmitting}
            submitActionLabel="创建"
            title={formValues.title}
          />
        </Card>

        <Card
          className="
            border border-border/80 bg-surface p-5
            sm:p-6
          "
        >
          <div
            className="
              mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-4
            "
          >
            <h2 className="text-sm font-semibold text-foreground">作品资料</h2>
            <Button
              isDisabled={submission.isSubmitting}
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => setQuickFillOpen(true)}
            >
              <ClipboardPaste aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              <span>一键填充</span>
            </Button>
          </div>

          <form
            className="flex flex-col gap-6"
            id={formId}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <WorkFormFields
              form={form}
              isSubmitting={submission.isSubmitting}
              titleServerError={submission.titleServerError}
              onClearServerError={submission.clearServerErrors}
              onFieldManualChange={handleFieldManualChange}
            />

            {bannerError !== null ? <FormAlertBanner message={bannerError} /> : null}
          </form>
        </Card>
      </div>

      <WorkQuickFillDialog
        currentValues={formValues}
        manuallyEditedFields={manuallyEditedFields}
        open={quickFillOpen}
        onApply={handleApplyQuickFill}
        onOpenChange={setQuickFillOpen}
      />
    </WorkspaceShell>
  );
};
