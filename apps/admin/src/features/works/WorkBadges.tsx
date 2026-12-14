import { cn, tv } from '@/lib/tv';
import type { ContentType, SerialStatus } from '@moelian/contracts/common';

import {
  CONTENT_TYPE_BADGE_CLASSES,
  CONTENT_TYPE_LABELS,
  SERIAL_STATUS_BADGE_CLASSES,
  SERIAL_STATUS_LABELS,
} from './work-display';

const workBadgeVariants = tv({
  base: 'inline-flex items-center rounded-md border font-medium whitespace-nowrap',
  variants: {
    size: {
      xs: 'px-1.5 py-0.5 text-2xs',
      sm: 'px-2 py-0.5 text-xs',
    },
  },
  defaultVariants: {
    size: 'sm',
  },
});

export interface WorkContentTypeBadgeProps {
  contentType: ContentType;
  size?: 'xs' | 'sm';
  className?: string;
}

export const WorkContentTypeBadge = ({
  contentType,
  size = 'sm',
  className,
}: WorkContentTypeBadgeProps) => (
  <span
    className={cn(workBadgeVariants({ size }), CONTENT_TYPE_BADGE_CLASSES[contentType], className)}
  >
    {CONTENT_TYPE_LABELS[contentType]}
  </span>
);

export interface WorkSerialStatusBadgeProps {
  serialStatus: SerialStatus;
  size?: 'xs' | 'sm';
  className?: string;
}

export const WorkSerialStatusBadge = ({
  serialStatus,
  size = 'sm',
  className,
}: WorkSerialStatusBadgeProps) => (
  <span
    className={cn(
      workBadgeVariants({ size }),
      SERIAL_STATUS_BADGE_CLASSES[serialStatus],
      className,
    )}
  >
    {SERIAL_STATUS_LABELS[serialStatus]}
  </span>
);
