import { cleanup } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';
import { afterEach } from 'vitest';

// happy-dom@21 的 WAAPI mock 在 cancel() 后仍派发 finish 并抛未捕获 AbortError，单测统一跳过动画时长。
MotionGlobalConfig.skipAnimations = true;

afterEach(() => {
  cleanup();
});
