import { BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { tv } from 'tailwind-variants';

export interface EmptyStateProps {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly compact?: boolean;
  readonly className?: string;
}

const emptyStateVariants = tv({
  slots: {
    root: 'flex flex-col items-center justify-center text-center',
    iconWrap:
      'flex items-center justify-center rounded-full border border-border/70 bg-surface-secondary text-muted',
    title: 'font-medium text-foreground',
    description: 'max-w-sm text-muted',
    action: 'mt-4',
  },
  variants: {
    compact: {
      false: {
        root: 'px-6 py-12',
        iconWrap: 'mb-3.5 size-12',
        title: 'text-base',
        description: 'mt-1.5 text-sm leading-relaxed',
      },
      true: {
        root: 'px-4 py-7',
        iconWrap: 'mb-2.5 size-10',
        title: 'text-sm',
        description: 'mt-1 text-xs leading-relaxed',
        action: 'mt-3',
      },
    },
  },
  defaultVariants: {
    compact: false,
  },
});

export const EmptyState = ({
  icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) => {
  const styles = emptyStateVariants({ compact });
  const resolvedIcon =
    icon === undefined ? (
      <BookOpen aria-hidden="true" className="size-5" strokeWidth={1.5} />
    ) : (
      icon
    );

  return (
    <div className={styles.root({ className })}>
      {resolvedIcon !== null ? <div className={styles.iconWrap()}>{resolvedIcon}</div> : null}
      <p className={styles.title()}>{title}</p>
      {description ? <p className={styles.description()}>{description}</p> : null}
      {action ? <div className={styles.action()}>{action}</div> : null}
    </div>
  );
};
