import type { ReactNode } from 'react';

import { tv } from '@/lib/tv';

export type IconBadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
type IconBadgeSize = 'sm' | 'md' | 'lg';

export interface IconBadgeProps {
  readonly icon: ReactNode;
  readonly tone?: IconBadgeTone;
  readonly size?: IconBadgeSize;
  readonly className?: string;
}

const iconBadgeVariants = tv({
  base: 'inline-flex shrink-0 items-center justify-center border',
  variants: {
    tone: {
      neutral: 'border-border/65 bg-surface-secondary text-muted',
      accent: 'border-accent/15 bg-accent-soft text-accent',
      success: 'border-success/20 bg-success-soft text-success-soft-foreground',
      warning: 'border-warning/25 bg-warning-soft text-warning-soft-foreground',
      danger: 'border-danger/20 bg-danger-soft text-danger-soft-foreground',
    },
    size: {
      sm: `
        size-7 rounded-lg
        [&_svg]:size-3.5
      `,
      md: `
        size-9 rounded-xl
        [&_svg]:size-4
      `,
      lg: `
        size-11 rounded-2xl
        [&_svg]:size-5
      `,
    },
  },
  defaultVariants: {
    tone: 'accent',
    size: 'md',
  },
});

export const IconBadge = ({ icon, tone = 'accent', size = 'md', className }: IconBadgeProps) => (
  <span aria-hidden="true" className={iconBadgeVariants({ tone, size, className })}>
    {icon}
  </span>
);
