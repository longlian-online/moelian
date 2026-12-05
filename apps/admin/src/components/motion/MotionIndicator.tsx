import { m, useReducedMotion } from 'motion/react';

import { MOTION_SPRING, MOTION_TWEEN } from '@/lib/motion';

export interface MotionIndicatorProps {
  readonly layoutId: string;
  readonly className: string;
}

export const MotionIndicator = ({ layoutId, className }: MotionIndicatorProps) => {
  const shouldReduceMotion = useReducedMotion() === true;

  return (
    <m.span
      aria-hidden="true"
      className={className}
      layoutId={layoutId}
      transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_SPRING.snappy}
    />
  );
};
