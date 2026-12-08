import { Button, Popover, ProgressBar } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useState } from 'react';

import { MotionSize } from '@/components/motion/MotionSize';
import { TruncatedText } from '@/components/TruncatedText';
import { DEFAULT_STAGING_SEARCH } from '@/features/staging/search';
import { DEFAULT_WORK_STUDIO_SEARCH } from '@/features/works/work-search-params';
import { MOTION_SIZE_DURATION_MS, MOTION_TWEEN } from '@/lib/motion';
import { orpc } from '@/lib/orpc';
import { tv } from '@/lib/tv';
import { confirm } from '@/stores/confirm.store';
import type { UploadJobSnapshot, UploadJobStatus } from '@moelian/upload-engine/client';

import { uploadEngine, useUploadSnapshot } from './engine';

const uploadCapsuleVariants = tv({
  base: `
    relative inline-flex h-8 studio-press cursor-pointer items-center border px-2.5 text-xs
    leading-none font-medium whitespace-nowrap transition-colors
    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
  `,
  variants: {
    tone: {
      failed: `
        rounded-full border-warning/40 bg-warning/15 text-foreground
        hover:bg-warning/25
      `,
      ready: `
        rounded-full border-accent/30 bg-accent-soft text-accent-soft-foreground
        hover:bg-accent-soft-hover
      `,
      active: `
        rounded-full border-border bg-surface text-foreground shadow-xs
        hover:bg-surface-secondary
      `,
      idle: `
        rounded-lg border-transparent bg-transparent text-muted
        hover:bg-surface-secondary hover:text-foreground
      `,
    },
  },
});

const JOB_STATUS_LABELS: Readonly<Record<UploadJobStatus, string>> = {
  queued: '排队中',
  running: '传输中',
  paused: '已暂停',
  completed: '已完成',
  'partial-failed': '部分失败',
  failed: '失败',
  cancelled: '已取消',
};

const resolveJobModeLabel = (job: UploadJobSnapshot): string => {
  if (job.replaceChapterId !== null) {
    return '单章替换';
  }
  return job.autoPromote ? '直传入库' : '传至暂存';
};

const handleCancelJob = async (job: UploadJobSnapshot): Promise<void> => {
  const confirmed = await confirm({
    title: '取消当前上传任务？',
    description: '将中止未完成的上传并清理云端未封板暂存分片，已完成的章节不受影响。',
    confirmLabel: '确认取消',
    cancelLabel: '继续上传',
    tone: 'danger',
  });
  if (confirmed) {
    await uploadEngine.control(job.jobId, 'cancel');
  }
};

const UploadJobTitle = ({ job }: { readonly job: UploadJobSnapshot }) => {
  // enabled: false 仅响应式订阅作品详情缓存，不额外发网络请求。
  const cachedWorkQuery = useQuery({
    ...orpc.admin.works.get.queryOptions({
      input: { params: { id: job.workId ?? 1 } },
    }),
    enabled: false,
  });

  const title =
    job.sourceBundleName !== null && job.sourceBundleName.trim().length > 0
      ? job.sourceBundleName
      : job.workId !== null
        ? (cachedWorkQuery.data?.title ?? `作品 #${job.workId}`)
        : (job.units[0]?.title ?? '批量上传任务');

  return <TruncatedText className="text-xs font-medium text-foreground" text={title} />;
};

export const UploadCapsule = () => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const snapshot = useUploadSnapshot();
  const { capsule } = snapshot;

  const restoredJobs = snapshot.jobs.filter(
    (job) => job.restored && job.status === 'paused' && job.capabilities.canResume,
  );
  const manuallyPausedCount = snapshot.jobs.filter(
    (job) => !job.restored && job.status === 'paused' && job.capabilities.canResume,
  ).length;

  const hasFailures = capsule.failedJobCount > 0;
  const restoredPendingCount = capsule.restoredPendingCount;
  const hasRestoredPending = restoredPendingCount > 0;
  const hasManuallyPaused = manuallyPausedCount > 0;

  const tone =
    capsule.mode === 'attention'
      ? hasFailures || hasRestoredPending || hasManuallyPaused
        ? 'failed'
        : 'ready'
      : capsule.mode === 'active'
        ? 'active'
        : 'idle';

  const handleResumeRestored = (): void => {
    for (const job of restoredJobs) {
      void uploadEngine.control(job.jobId, 'resume');
    }
  };

  const attentionKey = hasFailures
    ? 'failed'
    : hasRestoredPending
      ? 'restored'
      : hasManuallyPaused
        ? 'paused'
        : 'completed';

  return (
    <Popover isOpen={popoverOpen} onOpenChange={setPopoverOpen}>
      <Popover.Trigger
        aria-label="打开上传队列"
        className={uploadCapsuleVariants({ tone })}
        data-mode={capsule.mode}
        data-testid="upload-capsule"
      >
        <MotionSize
          axis="width"
          contentClassName="relative inline-flex items-center"
          durationMs={MOTION_SIZE_DURATION_MS}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {capsule.mode === 'idle' ? (
              <m.span
                key="idle"
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-1.5"
                exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
                initial={{ opacity: 0, scale: 0.96 }}
                transition={MOTION_TWEEN.enter}
              >
                <CloudUpload aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span
                  className="
                    hidden
                    sm:inline
                  "
                >
                  上传队列
                </span>
              </m.span>
            ) : null}

            {capsule.mode === 'active' ? (
              <m.span
                key="active"
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-2"
                exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
                initial={{ opacity: 0, scale: 0.96 }}
                transition={MOTION_TWEEN.enter}
              >
                <Loader2
                  aria-hidden="true"
                  className="
                    size-3.5 animate-spin text-accent
                    motion-reduce:animate-none
                  "
                />
                <span
                  className="
                    hidden
                    sm:inline
                  "
                >
                  {capsule.activePhase === 'processing' ? '处理中' : '上传中'}
                </span>
                <span className="relative h-1.5 w-12 overflow-hidden rounded-full bg-surface-tertiary">
                  <m.span
                    animate={{ scaleX: capsule.progressPercent / 100 }}
                    className="block size-full origin-left rounded-full bg-accent"
                    initial={false}
                    transition={MOTION_TWEEN.enter}
                  />
                </span>
                <span className="font-semibold text-accent tabular-nums">
                  {capsule.progressPercent}%
                </span>
                {capsule.queuedCount > 0 ? (
                  <span
                    className="
                      rounded-full bg-surface-secondary px-1.5 py-0.5 text-2xs font-medium
                      text-muted tabular-nums
                    "
                  >
                    +{capsule.queuedCount} 排队
                  </span>
                ) : null}
              </m.span>
            ) : null}

            {capsule.mode === 'attention' ? (
              <m.span
                key={attentionKey}
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-1.5"
                exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
                initial={{ opacity: 0, scale: 0.96 }}
                transition={MOTION_TWEEN.enter}
              >
                {hasFailures ? (
                  <>
                    <AlertTriangle
                      aria-hidden="true"
                      className="size-3.5 text-warning"
                      strokeWidth={1.75}
                    />
                    <span className="tabular-nums">有失败项</span>
                  </>
                ) : hasRestoredPending ? (
                  <>
                    <RotateCcw
                      aria-hidden="true"
                      className="size-3.5 text-warning"
                      strokeWidth={1.75}
                    />
                    <span className="tabular-nums">待续传 {restoredPendingCount} 项</span>
                  </>
                ) : hasManuallyPaused ? (
                  <>
                    <Pause
                      aria-hidden="true"
                      className="size-3.5 text-warning"
                      strokeWidth={1.75}
                    />
                    <span className="tabular-nums">已暂停 {manuallyPausedCount} 项</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2
                      aria-hidden="true"
                      className="size-3.5 text-accent"
                      strokeWidth={1.75}
                    />
                    <span className="tabular-nums">已完成 {capsule.completedUnits} 话</span>
                  </>
                )}
              </m.span>
            ) : null}
          </AnimatePresence>
        </MotionSize>
      </Popover.Trigger>

      <Popover.Content className="w-96 max-w-[calc(100vw-2rem)] p-0" placement="bottom end">
        <Popover.Dialog
          className="flex flex-col overflow-hidden p-0"
          data-testid="upload-queue-popover"
        >
          <div className="flex items-center justify-between gap-2 border-b border-separator px-4 py-3">
            <Popover.Heading className="text-sm font-semibold text-foreground">
              后台传输队列
            </Popover.Heading>
            {snapshot.jobs.length > 0 ? (
              <span className="text-xs text-muted tabular-nums">共 {snapshot.jobs.length} 项</span>
            ) : null}
          </div>

          {!snapshot.opfsAvailable ? (
            <div
              className="
                border-b border-separator bg-warning/10 px-4 py-2 text-2xs/relaxed text-foreground
              "
            >
              当前浏览器不支持 OPFS 断点缓存，刷新页面后需重新选择原文件。
            </div>
          ) : null}

          {hasRestoredPending ? (
            <div
              className="
                flex items-center justify-between gap-2 border-b border-warning/30 bg-warning/10
                px-4 py-2.5 text-xs
              "
              data-testid="upload-restore-banner"
            >
              <span className="min-w-0 flex-1 text-foreground">
                检测到 {restoredPendingCount} 项待续传任务，可直接原地继续。
              </span>
              <Button size="sm" type="button" variant="primary" onPress={handleResumeRestored}>
                全部继续上传
              </Button>
            </div>
          ) : null}

          <div className="studio-scrollbar max-h-96 overflow-y-auto p-3">
            {snapshot.jobs.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">暂无进行中的上传任务</p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {snapshot.jobs.map((job) => {
                  const failedUnits = job.units.filter(
                    (unit) => unit.status === 'failed' && unit.error !== null,
                  );
                  const sealedUnits = job.units.filter(
                    (unit) => unit.status === 'ready' && unit.stagingUnitId !== null,
                  );
                  const isFinished = job.status === 'completed' || job.status === 'partial-failed';
                  const showStagingCta = !job.autoPromote && isFinished && sealedUnits.length > 0;
                  const singleSealedUnitId =
                    sealedUnits.length === 1 ? (sealedUnits[0]?.stagingUnitId ?? null) : null;
                  const progressColor =
                    job.status === 'failed' || job.status === 'partial-failed'
                      ? 'danger'
                      : job.status === 'completed'
                        ? 'success'
                        : 'accent';

                  return (
                    <div
                      key={job.jobId}
                      className="
                        flex flex-col gap-2 rounded-xl border border-separator
                        bg-surface-secondary/40 p-3
                      "
                      data-testid={`upload-job-${job.jobId}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <UploadJobTitle job={job} />
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-2xs text-muted">
                            <span className="rounded-full bg-surface px-1.5 py-0.5 text-foreground">
                              {resolveJobModeLabel(job)}
                            </span>
                            <span>{JOB_STATUS_LABELS[job.status]}</span>
                            <span className="tabular-nums">
                              {job.completedUnits}/{job.totalUnits} 话
                            </span>
                            {job.failedUnits > 0 ? (
                              <span className="text-danger tabular-nums">
                                {job.failedUnits} 话失败
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
                          {job.progressPercent}%
                        </span>
                      </div>

                      <ProgressBar
                        aria-label={`任务 ${job.jobId} 上传进度`}
                        color={progressColor}
                        size="sm"
                        value={job.progressPercent}
                      >
                        <ProgressBar.Track>
                          <ProgressBar.Fill />
                        </ProgressBar.Track>
                      </ProgressBar>

                      {failedUnits.length > 0 ? (
                        <ul
                          className="
                            space-y-1 rounded-lg bg-danger-soft/70 px-2.5 py-1.5 text-2xs/relaxed
                            text-danger-soft-foreground
                          "
                        >
                          {failedUnits.map((unit) => (
                            <li key={unit.unitClientId} className="wrap-break-word">
                              {unit.title}：{unit.error}
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                        {showStagingCta ? (
                          <>
                            <Link
                              className="
                                mr-auto inline-flex h-8 studio-press items-center gap-1 rounded-lg
                                bg-accent-soft px-2.5 text-xs font-medium
                                text-accent-soft-foreground transition-colors
                                hover:bg-accent-soft-hover
                              "
                              data-testid={`upload-job-staging-cta-${job.jobId}`}
                              search={
                                singleSealedUnitId !== null
                                  ? { ...DEFAULT_STAGING_SEARCH, unitId: singleSealedUnitId }
                                  : DEFAULT_STAGING_SEARCH
                              }
                              to="/staging"
                              onClick={() => setPopoverOpen(false)}
                            >
                              <span>
                                {singleSealedUnitId !== null ? '前往收稿台整理' : '前往收稿台'}
                              </span>
                              <ArrowRight
                                aria-hidden="true"
                                className="size-3 shrink-0"
                                strokeWidth={1.75}
                              />
                            </Link>
                            {job.workId !== null ? (
                              <Link
                                className="
                                  inline-flex h-8 studio-press items-center gap-1 rounded-lg border
                                  border-separator bg-surface px-2 text-xs font-medium text-muted
                                  transition-colors
                                  hover:bg-surface-secondary hover:text-foreground
                                "
                                params={{ workId: String(job.workId) }}
                                search={DEFAULT_WORK_STUDIO_SEARCH}
                                to="/works/$workId"
                                onClick={() => setPopoverOpen(false)}
                              >
                                查看作品
                              </Link>
                            ) : null}
                          </>
                        ) : null}

                        {job.capabilities.canPause ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="tertiary"
                            onPress={() => void uploadEngine.control(job.jobId, 'pause')}
                          >
                            <Pause aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            暂停
                          </Button>
                        ) : null}

                        {job.capabilities.canResume ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="secondary"
                            onPress={() => void uploadEngine.control(job.jobId, 'resume')}
                          >
                            <Play aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            继续
                          </Button>
                        ) : null}

                        {job.capabilities.canRetry ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="secondary"
                            onPress={() => void uploadEngine.control(job.jobId, 'retry')}
                          >
                            <RotateCcw aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            重试
                          </Button>
                        ) : null}

                        {job.capabilities.canCancel ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="tertiary"
                            onPress={() => void handleCancelJob(job)}
                          >
                            <X aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            取消
                          </Button>
                        ) : null}

                        {job.capabilities.canDismiss ? (
                          <Button
                            size="sm"
                            type="button"
                            variant="tertiary"
                            onPress={() => void uploadEngine.control(job.jobId, 'dismiss')}
                          >
                            <Trash2 aria-hidden="true" className="size-3" strokeWidth={1.75} />
                            移除
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
};
