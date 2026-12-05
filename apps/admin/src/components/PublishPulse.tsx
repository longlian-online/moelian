import { m, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { MOTION_EASE, MOTION_SPRING, MOTION_TWEEN } from '@/lib/motion';

export interface PublishPulseProps {
  readonly pulseKey: string | number;
  readonly children: ReactNode;
  readonly className?: string;
}

export const PublishPulse = ({ pulseKey, children, className }: PublishPulseProps) => {
  const shouldReduceMotion = useReducedMotion() === true;
  const [previousKey, setPreviousKey] = useState(pulseKey);
  const [pulseCount, setPulseCount] = useState(0);

  if (pulseKey !== previousKey) {
    setPreviousKey(pulseKey);
    setPulseCount((count) => count + 1);
  }

  const rootClassName =
    className === undefined
      ? 'relative inline-flex items-center'
      : `relative inline-flex items-center ${className}`;

  if (pulseCount === 0) {
    return <span className={rootClassName}>{children}</span>;
  }

  return (
    <span className={rootClassName}>
      <m.span
        key={`halo-${pulseCount}`}
        animate={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 1.26 }}
        aria-hidden="true"
        className="pointer-events-none absolute -inset-1 rounded-full border border-accent/45 bg-accent/15"
        initial={shouldReduceMotion ? { opacity: 0.45 } : { opacity: 0.55, scale: 0.94 }}
        transition={{ duration: 0.44, ease: MOTION_EASE.out }}
      />
      <m.span
        key={`badge-${pulseCount}`}
        animate={shouldReduceMotion ? { opacity: 1 } : { scale: 1 }}
        className="inline-flex items-center"
        initial={shouldReduceMotion ? { opacity: 0.72 } : { scale: 0.9 }}
        transition={shouldReduceMotion ? MOTION_TWEEN.fade : MOTION_SPRING.delight}
      >
        {children}
      </m.span>
    </span>
  );
};
