import { Chip } from '@heroui/react';
import type { ReactNode } from 'react';

import { tv } from '@/lib/tv';

export type StatusBadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface StatusBadgeProps {
  tone?: StatusBadgeTone;
  variant?: 'primary' | 'secondary' | 'tertiary' | 'soft';
  size?: 'sm' | 'md' | 'lg';
  dot?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

const TONE_TO_CHIP_COLOR: Record<
  StatusBadgeTone,
  'default' | 'accent' | 'success' | 'warning' | 'danger'
> = {
  neutral: 'default',
  accent: 'accent',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

const statusDotVariants = tv({
  base: 'size-1.5 shrink-0 rounded-full',
  variants: {
    tone: {
      neutral: 'bg-muted',
      accent: 'bg-accent',
      success: 'bg-success',
      warning: 'bg-warning',
      danger: 'bg-danger',
    },
  },
});

export const StatusBadge = ({
  tone = 'neutral',
  variant = 'soft',
  size = 'sm',
  dot = false,
  icon,
  children,
  className,
}: StatusBadgeProps) => (
  <Chip className={className} color={TONE_TO_CHIP_COLOR[tone]} size={size} variant={variant}>
    {dot ? (
      <span aria-hidden="true" className={statusDotVariants({ tone })} data-slot="status-dot" />
    ) : null}
    {icon}
    <Chip.Label>{children}</Chip.Label>
  </Chip>
);
