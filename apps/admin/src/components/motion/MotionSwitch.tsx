import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

import { MOTION_TWEEN } from '@/lib/motion';

export interface MotionSwitchProps {
  readonly contentKey: string | number;
  readonly children: ReactNode;
  readonly mode?: 'wait' | 'popLayout';
  readonly distance?: number;
  readonly className?: string;
}

export const MotionSwitch = ({
  contentKey,
  children,
  mode = 'popLayout',
  distance = 5,
  className,
}: MotionSwitchProps) => {
  const shouldReduceMotion = useReducedMotion() === true;

  return (
    <div className="relative min-w-0">
      <AnimatePresence initial={false} mode={mode}>
        <m.div
          key={contentKey}
          animate={{ opacity: 1, y: 0 }}
          className={
            className === undefined
              ? 'w-full min-w-0'
              : `
                w-full min-w-0
                ${className}
              `
          }
          exit={
            shouldReduceMotion
              ? { opacity: 0, transition: MOTION_TWEEN.fade }
              : { opacity: 0, y: -Math.round(distance * 0.6), transition: MOTION_TWEEN.exit }
          }
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: distance }}
          transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_TWEEN.enter}
        >
          {children}
        </m.div>
      </AnimatePresence>
    </div>
  );
};
