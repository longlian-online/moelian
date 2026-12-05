import { CheckCircle2, CloudUpload, Loader2 } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';

import { MotionSize } from '@/components/motion/MotionSize';
import { MOTION_EASE, MOTION_TWEEN } from '@/lib/motion';

import type { MockUploadCapsuleMode } from './mock-data';

export interface PlaygroundUploadCapsuleProps {
  readonly mode: MockUploadCapsuleMode;
  readonly progress: number;
  readonly readyCount: number;
  readonly onPress: () => void;
}

export const PlaygroundUploadCapsule = ({
  mode,
  progress,
  readyCount,
  onPress,
}: PlaygroundUploadCapsuleProps) => {
  const toneClass =
    mode === 'ready'
      ? 'border-accent/30 bg-accent-soft text-accent-soft-foreground hover:bg-accent-soft-hover'
      : mode === 'running'
        ? 'border-border bg-surface text-foreground shadow-xs hover:bg-surface-secondary'
        : 'border-transparent bg-transparent text-muted hover:bg-surface-secondary hover:text-foreground';

  return (
    <button
      aria-label="打开全局上传中心"
      className={`studio-press relative inline-flex h-8 items-center rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${toneClass}`}
      data-testid="upload-capsule"
      type="button"
      onClick={onPress}
    >
      <MotionSize
        axis="width"
        contentClassName="relative inline-flex items-center"
        durationMs={220}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {mode === 'idle' ? (
            <m.span
              key="idle"
              animate={{ opacity: 1, scale: 1 }}
              className="inline-flex items-center gap-1.5"
              exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
              initial={{ opacity: 0, scale: 0.96 }}
              transition={MOTION_TWEEN.enter}
            >
              <CloudUpload aria-hidden="true" className="size-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">上传中心</span>
            </m.span>
          ) : null}

          {mode === 'running' ? (
            <m.span
              key="running"
              animate={{ opacity: 1, scale: 1 }}
              className="inline-flex items-center gap-2"
              exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
              initial={{ opacity: 0, scale: 0.96 }}
              transition={MOTION_TWEEN.enter}
            >
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-accent" />
              <span className="hidden sm:inline">转码中</span>
              <span className="relative h-1.5 w-12 overflow-hidden rounded-full bg-surface-tertiary">
                <m.span
                  animate={{ scaleX: progress / 100 }}
                  className="block size-full origin-left rounded-full bg-accent"
                  initial={false}
                  transition={{ duration: 0.25, ease: MOTION_EASE.out }}
                />
              </span>
              <span className="font-semibold text-accent tabular-nums">{progress}%</span>
            </m.span>
          ) : null}

          {mode === 'ready' ? (
            <m.span
              key="ready"
              animate={{ opacity: 1, scale: 1 }}
              className="inline-flex items-center gap-1.5"
              exit={{ opacity: 0, scale: 0.96, transition: MOTION_TWEEN.exit }}
              initial={{ opacity: 0, scale: 0.96 }}
              transition={MOTION_TWEEN.enter}
            >
              <CheckCircle2
                aria-hidden="true"
                className="size-3.5 text-accent"
                strokeWidth={1.75}
              />
              <span className="tabular-nums">待发布 {readyCount} 话</span>
            </m.span>
          ) : null}
        </AnimatePresence>
      </MotionSize>
    </button>
  );
};
