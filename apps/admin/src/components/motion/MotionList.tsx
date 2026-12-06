import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import type { ReactNode, Ref } from 'react';

import { MOTION_SPRING, MOTION_TWEEN } from '@/lib/motion';

export interface MotionListProps {
  readonly children: ReactNode;
  readonly className?: string;
}

export interface MotionListItemProps {
  readonly ref?: Ref<HTMLDivElement>;
  readonly children: ReactNode;
  readonly className?: string;
}

export const MotionList = ({ children, className }: MotionListProps) => (
  <div
    className={
      className === undefined
        ? 'relative'
        : `
          relative
          ${className}
        `
    }
  >
    <AnimatePresence initial={false} mode="popLayout">
      {children}
    </AnimatePresence>
  </div>
);

export const MotionListItem = ({ ref, children, className }: MotionListItemProps) => {
  const shouldReduceMotion = useReducedMotion() === true;

  return (
    <m.div
      ref={ref}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      className={className}
      exit={
        shouldReduceMotion
          ? { opacity: 0, transition: MOTION_TWEEN.fade }
          : { opacity: 0, scale: 0.97, transition: MOTION_TWEEN.exit }
      }
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: -10 }}
      layout={shouldReduceMotion ? false : 'position'}
      transition={
        shouldReduceMotion
          ? MOTION_TWEEN.fade
          : {
              layout: MOTION_SPRING.list,
              opacity: MOTION_TWEEN.enter,
              scale: MOTION_SPRING.list,
              y: MOTION_SPRING.list,
            }
      }
    >
      {children}
    </m.div>
  );
};
