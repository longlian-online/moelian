import { BookOpen } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { tv } from 'tailwind-variants';

export const WORK_COVER_ASPECT_RATIO = 278 / 400;

export interface WorkCoverProps {
  readonly src?: string | null;
  readonly alt: string;
  readonly size?: 'xs' | 'sm' | 'md' | 'fluid';
  readonly badgeTopLeft?: ReactNode;
  readonly badgeTopRight?: ReactNode;
  readonly hoverLift?: boolean;
  readonly className?: string;
}

const workCoverVariants = tv({
  slots: {
    root: 'relative aspect-[278/400] shrink-0 overflow-hidden rounded-lg border border-border/60 bg-surface-secondary select-none',
    fallback:
      'flex size-full flex-col items-center justify-center gap-1.5 bg-linear-to-b from-surface-secondary to-surface-tertiary/80 text-muted',
    icon: 'opacity-70',
    badgeLeft: 'pointer-events-none absolute z-10',
    badgeRight: 'pointer-events-none absolute z-10',
  },
  variants: {
    size: {
      xs: {
        root: 'w-10 rounded-md',
        icon: 'size-3.5',
        badgeLeft: 'top-1 left-1',
        badgeRight: 'top-1 right-1',
      },
      sm: {
        root: 'w-14 rounded-md',
        icon: 'size-4',
        badgeLeft: 'top-1 left-1',
        badgeRight: 'top-1 right-1',
      },
      md: {
        root: 'w-24',
        icon: 'size-5',
        badgeLeft: 'top-1.5 left-1.5',
        badgeRight: 'top-1.5 right-1.5',
      },
      fluid: {
        root: 'w-full',
        icon: 'size-6',
        badgeLeft: 'top-2 left-2',
        badgeRight: 'top-2 right-2',
      },
    },
    hoverLift: {
      true: {
        root: 'studio-cover-hover',
      },
      false: {},
    },
  },
  defaultVariants: {
    size: 'fluid',
    hoverLift: false,
  },
});

export const WorkCover = ({
  src,
  alt,
  size = 'fluid',
  badgeTopLeft,
  badgeTopRight,
  hoverLift = false,
  className,
}: WorkCoverProps) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const normalizedSrc = src?.trim() ?? '';
  const showFallback = normalizedSrc.length === 0 || failedSrc === normalizedSrc;
  const styles = workCoverVariants({ size, hoverLift });
  const showPlaceholderLabel = size === 'md' || size === 'fluid';

  return (
    <div className={styles.root({ className })}>
      {showFallback ? (
        <div className={styles.fallback()} data-testid="work-cover-fallback">
          <span className="sr-only">{alt}</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1.5 w-px bg-border/50"
          />
          <BookOpen aria-hidden="true" className={styles.icon()} />
          {showPlaceholderLabel ? (
            <span className="text-[11px] text-muted/85">暂无封面</span>
          ) : null}
        </div>
      ) : (
        <img
          alt={alt}
          className="size-full object-cover"
          decoding="async"
          loading="lazy"
          src={normalizedSrc}
          onError={() => setFailedSrc(normalizedSrc)}
        />
      )}
      {badgeTopLeft ? <div className={styles.badgeLeft()}>{badgeTopLeft}</div> : null}
      {badgeTopRight ? <div className={styles.badgeRight()}>{badgeTopRight}</div> : null}
    </div>
  );
};
