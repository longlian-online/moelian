import { Button, Card, Spinner, toast } from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, BookPlus } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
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

  return (
    <div
      className="
        mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6
        sm:px-6
        lg:px-8
      "
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            className="
              inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted
              transition-colors
              hover:bg-surface-secondary hover:text-foreground
            "
            search={DEFAULT_WORKS_SEARCH}
            to="/works"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            返回书库
          </Link>
          <span aria-hidden="true" className="text-border">
            /
          </span>
          <div className="flex items-center gap-2">
            <IconBadge icon={<BookPlus strokeWidth={1.75} />} size="sm" tone="accent" />
            <h2 className="text-lg font-semibold text-foreground">新书入库</h2>
          </div>
        </div>
      </div>

      <div
        className="
          grid grid-cols-1 items-start gap-6
          lg:grid-cols-[300px_minmax(0,1fr)]
        "
      >
        <Card
          className="
            border border-border/80 bg-surface p-5
            lg:sticky lg:top-6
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

            <div
              className="
                flex flex-wrap items-center justify-end gap-2.5 border-t border-separator pt-4
              "
            >
              <Button
                isDisabled={submission.isSubmitting && !submission.isUploadingCover}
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
              <Button isPending={submission.isSubmitting} type="submit" variant="primary">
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
          </form>
        </Card>
      </div>
    </div>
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
