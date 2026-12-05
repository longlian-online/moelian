import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

import { MOTION_SPRING, MOTION_TWEEN } from '@/lib/motion';

export interface MotionFloatBarProps {
  readonly visible: boolean;
  readonly children: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}

export const MotionFloatBar = ({ visible, children, className, testId }: MotionFloatBarProps) => {
  const shouldReduceMotion = useReducedMotion() === true;

  return (
    <AnimatePresence>
      {visible ? (
        <m.div
          key="motion-float-bar"
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className={className}
          data-testid={testId}
          exit={
            shouldReduceMotion
              ? { opacity: 0, transition: MOTION_TWEEN.fade }
              : { opacity: 0, scale: 0.97, y: 10, transition: MOTION_TWEEN.exit }
          }
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 14 }}
          transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_SPRING.snappy}
        >
          {children}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
};
