export const MOTION_SIZE_DURATION_MS = 260;
export const MOTION_CHART_DURATION_MS = 320;

export const MOTION_EASE = {
  out: [0.23, 1, 0.32, 1] as const,
  drawer: [0.32, 0.72, 0, 1] as const,
};

export const MOTION_EASE_CSS = {
  out: `cubic-bezier(${MOTION_EASE.out.join(', ')})`,
};

export const MOTION_SPRING = {
  snappy: { type: 'spring' as const, bounce: 0, duration: 0.26 },
  list: { type: 'spring' as const, bounce: 0, duration: 0.32 },
  delight: { type: 'spring' as const, bounce: 0.22, duration: 0.42 },
};

export const MOTION_TWEEN = {
  enter: { duration: 0.18, ease: MOTION_EASE.out },
  exit: { duration: 0.12, ease: MOTION_EASE.out },
  fade: { duration: 0.16, ease: 'easeOut' as const },
};
