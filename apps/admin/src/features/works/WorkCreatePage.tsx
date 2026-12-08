import { Button, Card, Spinner, toast } from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';

import { useDirtyLeaveBlocker } from './useDirtyLeaveBlocker';
import { useWorkFormSubmission } from './useWorkFormSubmission';
import {
  areWorkFormValuesEqual,
  DEFAULT_CREATE_WORK_VALUES,
  toWorkCreateBody,
} from './work-form.schema';
import type { WorkFormValues } from './work-form.schema';
import { DEFAULT_WORK_STUDIO_SEARCH, DEFAULT_WORKS_SEARCH } from './work-search-params';
import { WorkCoverWorkbench } from './WorkCoverWorkbench';
import { resolveFirstFormError, useWorkForm, WorkFormFields } from './WorkFormFields';

export interface WorkCreatePageViewProps {
  readonly onCreated: (workId: number) => void;
  readonly onCancel: () => void;
}

export const WorkCreatePageView = ({ onCreated, onCancel }: WorkCreatePageViewProps) => {
  const submission = useWorkFormSubmission();
  const allowNextNavigationRef = useRef<() => void>(() => undefined);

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
        onCreated(created.id);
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
              onCancel();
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
            />

            {bannerError !== null ? <FormAlertBanner message={bannerError} /> : null}
          </form>
        </Card>
      </div>
    </WorkspaceShell>
  );
};

export const WorkCreatePage = () => {
  const navigate = useNavigate({ from: '/works/new' });

  return (
    <WorkCreatePageView
      onCancel={() => void navigate({ to: '/works', search: DEFAULT_WORKS_SEARCH })}
      onCreated={(workId) =>
        void navigate({
          to: '/works/$workId',
          params: { workId: String(workId) },
          search: DEFAULT_WORK_STUDIO_SEARCH,
        })
      }
    />
  );
};
