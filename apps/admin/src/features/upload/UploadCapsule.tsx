import { AlertTriangle, CheckCircle2, CloudUpload, Loader2 } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';

import { MotionSize } from '@/components/motion/MotionSize';
import { MOTION_SIZE_DURATION_MS, MOTION_TWEEN } from '@/lib/motion';
import { tv } from '@/lib/tv';

import { selectCapsuleSummary, useUploadCenterStore } from './upload-center.store';

const uploadCapsuleVariants = tv({
  base: `
    relative inline-flex h-8 studio-press items-center border px-2.5 text-xs leading-none
    font-medium whitespace-nowrap transition-colors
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

export const UploadCapsule = () => {
  const summary = useUploadCenterStore(useShallow(selectCapsuleSummary));
  const setDrawerOpen = useUploadCenterStore((state) => state.setDrawerOpen);
  const selectTask = useUploadCenterStore((state) => state.selectTask);

  const hasFailures = summary.failedTaskCount > 0;
  const tone =
    summary.mode === 'attention'
      ? hasFailures
        ? 'failed'
        : 'ready'
      : summary.mode === 'active'
        ? 'active'
        : 'idle';

  const handlePress = (): void => {
    if (summary.focusTaskId !== null) {
      selectTask(summary.focusTaskId);
    }
    setDrawerOpen(true);
  };

  return (
    <button
      aria-label="打开全局上传中心"
      className={uploadCapsuleVariants({ tone })}
      data-mode={summary.mode}
      data-testid="upload-capsule"
      type="button"
      onClick={handlePress}
    >
      <MotionSize
        axis="width"
        contentClassName="relative inline-flex items-center"
        durationMs={MOTION_SIZE_DURATION_MS}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {summary.mode === 'idle' ? (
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
                上传中心
              </span>
            </m.span>
          ) : null}

          {summary.mode === 'active' ? (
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
              {summary.activePhase === 'uploading' ? (
                <>
                  <span
                    className="
                      hidden
                      sm:inline
                    "
                  >
                    上传中
                  </span>
                  <span className="relative h-1.5 w-12 overflow-hidden rounded-full bg-surface-tertiary">
                    <m.span
                      animate={{ scaleX: summary.progressPercent / 100 }}
                      className="block size-full origin-left rounded-full bg-accent"
                      initial={false}
                      transition={MOTION_TWEEN.enter}
                    />
                  </span>
                  <span className="font-semibold text-accent tabular-nums">
                    {summary.progressPercent}%
                  </span>
                </>
              ) : (
                <span className="tabular-nums">
                  转码{' '}
                  {summary.totalCount > 0
                    ? `${summary.doneCount}/${summary.totalCount}`
                    : `${summary.progressPercent}%`}
                </span>
              )}
              {summary.queuedCount > 0 ? (
                <span
                  className="
                    rounded-full bg-surface-secondary px-1.5 py-0.5 text-2xs font-medium text-muted
                    tabular-nums
                  "
                >
                  +{summary.queuedCount} 排队
                </span>
              ) : null}
            </m.span>
          ) : null}

          {summary.mode === 'attention' ? (
            <m.span
              key={hasFailures ? 'failed' : 'ready'}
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
              ) : (
                <>
                  <CheckCircle2
                    aria-hidden="true"
                    className="size-3.5 text-accent"
                    strokeWidth={1.75}
                  />
                  <span className="tabular-nums">
                    待发布 {summary.readyToPublishChapterCount} 话
                  </span>
                </>
              )}
            </m.span>
          ) : null}
        </AnimatePresence>
      </MotionSize>
    </button>
  );
};
