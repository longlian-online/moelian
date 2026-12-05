import { MotionGlobalConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';

import { MOTION_EASE_CSS, MOTION_SIZE_DURATION_MS } from '@/lib/motion';

type MotionSizeAxis = 'height' | 'width' | 'both';

export interface MotionSizeProps {
  readonly children: ReactNode;
  readonly axis?: MotionSizeAxis;
  readonly durationMs?: number;
  readonly className?: string;
  readonly contentClassName?: string;
}

const SIZE_EPSILON_PX = 1;

const readElementSize = (
  element: HTMLElement,
  entry?: ResizeObserverEntry,
): { readonly width: number; readonly height: number } => {
  const box = entry?.borderBoxSize[0];
  if (box !== undefined) {
    return { width: box.inlineSize, height: box.blockSize };
  }
  const rect = element.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
};

const isMotionDisabled = (): boolean =>
  MotionGlobalConfig.skipAnimations === true ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const joinClasses = (base: string, extra?: string): string =>
  extra === undefined || extra.length === 0 ? base : `${base} ${extra}`;

/** 内容驱动的 auto→auto 容器尺寸过渡原语；由 WAAPI 驱动且静息态保持原生 auto 与 overflow:visible。 */
export const MotionSize = ({
  children,
  axis = 'height',
  durationMs = MOTION_SIZE_DURATION_MS,
  className,
  contentClassName,
}: MotionSizeProps) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (outer === null || inner === null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const trackHeight = axis === 'height' || axis === 'both';
    const trackWidth = axis === 'width' || axis === 'both';

    let committedHeight: number | null = null;
    let committedWidth: number | null = null;
    let activeAnimation: Animation | null = null;

    const stopActiveAnimation = () => {
      if (activeAnimation !== null) {
        activeAnimation.onfinish = null;
        activeAnimation.cancel();
        activeAnimation = null;
      }
      outer.style.overflow = '';
    };

    const observer = new ResizeObserver((entries) => {
      const next = readElementSize(inner, entries[0]);

      if (committedHeight === null || committedWidth === null) {
        committedHeight = next.height;
        committedWidth = next.width;
        return;
      }

      const heightChanged =
        trackHeight && Math.abs(next.height - committedHeight) >= SIZE_EPSILON_PX;
      const widthChanged = trackWidth && Math.abs(next.width - committedWidth) >= SIZE_EPSILON_PX;

      if (!heightChanged && !widthChanged) {
        return;
      }

      if (isMotionDisabled() || typeof outer.animate !== 'function') {
        committedHeight = next.height;
        committedWidth = next.width;
        stopActiveAnimation();
        return;
      }

      // 静息态读 committed 避免首帧已被 auto 塌缩；中途打断则读实时视觉 rect 无缝续接。
      const currentRect = outer.getBoundingClientRect();
      const startHeight = activeAnimation !== null ? currentRect.height : committedHeight;
      const startWidth = activeAnimation !== null ? currentRect.width : committedWidth;

      stopActiveAnimation();
      committedHeight = next.height;
      committedWidth = next.width;

      const fromFrame: Keyframe = {};
      const toFrame: Keyframe = {};
      if (trackHeight && Math.abs(next.height - startHeight) >= SIZE_EPSILON_PX) {
        fromFrame.height = `${startHeight}px`;
        toFrame.height = `${next.height}px`;
      }
      if (trackWidth && Math.abs(next.width - startWidth) >= SIZE_EPSILON_PX) {
        fromFrame.width = `${startWidth}px`;
        toFrame.width = `${next.width}px`;
      }

      if (fromFrame.height === undefined && fromFrame.width === undefined) {
        return;
      }

      outer.style.overflow = 'hidden';
      const animation = outer.animate([fromFrame, toFrame], {
        duration: durationMs,
        easing: MOTION_EASE_CSS.out,
      });
      activeAnimation = animation;
      animation.onfinish = () => {
        if (activeAnimation === animation) {
          activeAnimation = null;
          outer.style.overflow = '';
        }
      };
    });

    observer.observe(inner);

    return () => {
      observer.disconnect();
      stopActiveAnimation();
    };
  }, [axis, durationMs]);

  const outerBaseClass = axis === 'width' ? 'inline-block align-middle' : 'min-w-0';
  const innerBaseClass = axis === 'height' ? 'flow-root min-w-0' : 'w-max';

  return (
    <div ref={outerRef} className={joinClasses(outerBaseClass, className)}>
      <div ref={innerRef} className={joinClasses(innerBaseClass, contentClassName)}>
        {children}
      </div>
    </div>
  );
};
