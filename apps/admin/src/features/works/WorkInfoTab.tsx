import { Button, Spinner, toast } from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Layers, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { useDirtyLeaveBlocker } from '@/hooks/useDirtyLeaveBlocker';
import { orpc, orpcClient } from '@/lib/orpc/client';
import type { AdminWorkDetail } from '@moelian/contracts/admin';

import { useWorkForm } from './hooks/useWorkForm';
import { useWorkFormSubmission } from './hooks/useWorkFormSubmission';
import { deleteWorkWithConfirm, getWorkActionGuards } from './work-actions';
import {
  areWorkFormValuesEqual,
  resolveFirstFormError,
  toWorkUpdateBody,
  workDetailToFormValues,
} from './work-form.schema';
import type { WorkFormValues } from './work-form.schema';
import { WorkCoverWorkbench } from './WorkCoverWorkbench';
import { WorkFormFields } from './WorkFormFields';

export interface WorkInfoTabProps {
  work: AdminWorkDetail;
  onDeleted: () => void;
  onNavigateChapters: () => void;
}

const WorkInfoTabBody = ({ work, onDeleted, onNavigateChapters }: WorkInfoTabProps) => {
  const queryClient = useQueryClient();
  const serverValues = workDetailToFormValues(work);
  const [baselineValues, setBaselineValues] = useState<WorkFormValues>(serverValues);
  const [isDeleting, setIsDeleting] = useState(false);
  const syncedBaselineRef = useRef<WorkFormValues>(baselineValues);

  const submission = useWorkFormSubmission();
  const workGetKey = orpc.admin.works.get.key({ input: { params: { id: work.id } } });

  const form = useWorkForm({
    defaultValues: baselineValues,
    mode: 'update',
    onSubmit: async (values) => {
      await submission.executeSubmit({
        values,
        initialCoverId: work.coverId,
        externalBusy: isDeleting,
        fallbackErrorMessage: '保存作品资料失败，请稍后重试',
        submitRequest: (nextValues, coverId) =>
          orpcClient.admin.works.update({
            params: { id: work.id },
            body: toWorkUpdateBody(nextValues, coverId ?? null),
          }),
        onContentTypeLocked: () => {
          form.setFieldValue('contentType', work.contentType);
          void queryClient.invalidateQueries({ queryKey: workGetKey });
        },
        onSuccess: async (_, savedValues) => {
          syncedBaselineRef.current = savedValues;
          setBaselineValues(savedValues);
          form.reset(savedValues);
          // 先等待 works.get 重拉落定再清本地预览，防止封面保存后短暂闪回旧图。
          await queryClient.invalidateQueries({ queryKey: workGetKey });
          void queryClient.invalidateQueries({ queryKey: orpc.admin.works.list.key() });
          void queryClient.invalidateQueries({
            queryKey: orpc.admin.readerClassifications.summary.key({
              input: { params: { id: work.id } },
            }),
          });
          void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
          toast.success('作品资料已保存');
        },
      });
    },
  });

  const formValues = useSelector(form.store, (state) => state.values);
  const formErrors = useSelector(form.store, (state) => state.errors);
  const bannerError = submission.formError ?? resolveFirstFormError(formErrors);

  const isDirty =
    !areWorkFormValuesEqual(formValues, baselineValues) ||
    submission.pendingCover.kind !== 'unchanged';

  const { hasChapters } = getWorkActionGuards(work);

  // 仅在干净态同步服务端变化（如读者分类页采纳标签），脏态不销毁用户未保存草稿。
  if (
    !isDirty &&
    !submission.isSubmitting &&
    !areWorkFormValuesEqual(baselineValues, serverValues)
  ) {
    setBaselineValues(serverValues);
  }

  useEffect(() => {
    if (!areWorkFormValuesEqual(syncedBaselineRef.current, baselineValues)) {
      syncedBaselineRef.current = baselineValues;
      form.reset(baselineValues);
    }
  }, [baselineValues, form]);

  useEffect(() => {
    if (hasChapters && formValues.contentType !== work.contentType) {
      form.setFieldValue('contentType', work.contentType);
    }
  }, [form, formValues.contentType, hasChapters, work.contentType]);

  const { allowNextNavigation } = useDirtyLeaveBlocker({
    isDirty,
    disabled: submission.isSubmitting || isDeleting,
  });

  const handleResetChanges = (): void => {
    submission.resetCoverSession();
    syncedBaselineRef.current = serverValues;
    setBaselineValues(serverValues);
    form.reset(serverValues);
  };

  const handleDeleteWork = async (): Promise<void> => {
    if (isDeleting || submission.isSubmitting) {
      return;
    }
    const outcome = await deleteWorkWithConfirm(queryClient, work, setIsDeleting);
    if (outcome === 'deleted') {
      allowNextNavigation();
      onDeleted();
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div
        className="
          grid grid-cols-1 items-start gap-6
          lg:grid-cols-[280px_minmax(0,1fr)]
        "
      >
        <div className="rounded-2xl border border-separator bg-background/50 p-4">
          <WorkCoverWorkbench
            {...submission.coverWorkbenchBindings}
            author={formValues.author}
            existingCoverUrl={work.coverUrl}
            isSubmitting={submission.isSubmitting || isDeleting}
            submitActionLabel="保存"
            title={formValues.title}
          />
        </div>

        <form
          className="flex flex-col gap-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <WorkFormFields
            contentTypeLocked={hasChapters}
            form={form}
            isSubmitting={submission.isSubmitting || isDeleting}
            titleServerError={submission.titleServerError}
            onClearServerError={submission.clearServerErrors}
          />

          {bannerError !== null ? <FormAlertBanner message={bannerError} /> : null}

          <div
            className="
              flex flex-wrap items-center justify-end gap-2.5 border-t border-separator pt-4
            "
          >
            <Button
              isDisabled={!isDirty || (submission.isSubmitting && !submission.isUploadingCover)}
              type="button"
              variant="tertiary"
              onPress={() => {
                if (submission.abortUpload()) {
                  return;
                }
                handleResetChanges();
              }}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              {submission.isUploadingCover ? '取消上传' : '撤销修改'}
            </Button>

            <Button
              isDisabled={!isDirty || isDeleting}
              isPending={submission.isSubmitting}
              type="submit"
              variant="primary"
            >
              {({ isPending }) =>
                isPending ? (
                  <>
                    <Spinner color="current" size="sm" />
                    <span>{submission.isUploadingCover ? '上传封面中…' : '保存中…'}</span>
                  </>
                ) : (
                  <>
                    <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>保存修改</span>
                  </>
                )
              }
            </Button>
          </div>
        </form>
      </div>

      <section className="rounded-2xl border border-danger/25 bg-danger-soft/20 p-5">
        <div
          className="
            flex flex-col gap-4
            sm:flex-row sm:items-center sm:justify-between
          "
        >
          <div className="flex items-start gap-3">
            <span
              className="
                mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl
                bg-danger-soft text-danger-soft-foreground
              "
            >
              <AlertTriangle aria-hidden="true" className="size-4" strokeWidth={1.75} />
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold text-foreground">危险操作 · 删除作品</h3>
              <p className="text-xs/relaxed text-muted">
                {hasChapters
                  ? `当前仍有 ${work.totalChapterCount} 话未删除章节，请先前往章节区清空后再删除。`
                  : '删除后将解除全部标签关联并释放封面资源，请确认不再需要本作。'}
              </p>
            </div>
          </div>

          <div
            className="
              flex flex-wrap items-center gap-2
              sm:shrink-0
            "
          >
            {hasChapters ? (
              <Button
                className="whitespace-nowrap"
                size="sm"
                type="button"
                variant="secondary"
                onPress={onNavigateChapters}
              >
                <Layers aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                前往章节区
              </Button>
            ) : null}

            <Button
              className="whitespace-nowrap"
              isDisabled={hasChapters || submission.isSubmitting}
              isPending={isDeleting}
              size="sm"
              type="button"
              variant="danger"
              onPress={() => void handleDeleteWork()}
            >
              <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              删除作品
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
};

export const WorkInfoTab = ({ work, onDeleted, onNavigateChapters }: WorkInfoTabProps) => (
  <WorkInfoTabBody
    key={work.id}
    work={work}
    onDeleted={onDeleted}
    onNavigateChapters={onNavigateChapters}
  />
);
