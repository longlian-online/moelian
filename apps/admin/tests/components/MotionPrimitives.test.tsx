import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LayoutGroup, LazyMotion, MotionGlobalConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MotionFloatBar } from '@/components/motion/MotionFloatBar';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { MotionSize } from '@/components/motion/MotionSize';
import { PublishPulse } from '@/components/motion/PublishPulse';

const renderWithStrictMotion = (node: ReactNode) =>
  render(
    <LazyMotion features={domLayout} strict>
      {node}
    </LazyMotion>,
  );

const IndicatorTabsHarness = () => {
  const [tab, setTab] = useState<'a' | 'b'>('a');

  return (
    <div>
      <LayoutGroup id="test-tabs">
        <button type="button" onClick={() => setTab('a')}>
          视图 A
          {tab === 'a' ? <MotionIndicator className="h-0.5 bg-accent" layoutId="tab-pill" /> : null}
        </button>
        <button type="button" onClick={() => setTab('b')}>
          视图 B
          {tab === 'b' ? <MotionIndicator className="h-0.5 bg-accent" layoutId="tab-pill" /> : null}
        </button>
      </LayoutGroup>
      <div>{tab === 'a' ? '面板 A 内容' : '面板 B 内容'}</div>
    </div>
  );
};

describe('Motion primitives under LazyMotion(domLayout, strict)', () => {
  afterEach(() => {
    MotionGlobalConfig.skipAnimations = true;
    vi.unstubAllGlobals();
  });

  it('MotionIndicator 在 LayoutGroup 中随激活标签切换渲染', async () => {
    const user = userEvent.setup();
    renderWithStrictMotion(<IndicatorTabsHarness />);

    expect(screen.getByText('面板 A 内容')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '视图 B' }));
    await waitFor(() => {
      expect(screen.getByText('面板 B 内容')).toBeTruthy();
    });
  });

  it('MotionFloatBar 按 visible 挂载与卸载浮条', async () => {
    const { rerender } = renderWithStrictMotion(
      <MotionFloatBar testId="bulk-bar" visible={false}>
        批操作条
      </MotionFloatBar>,
    );

    expect(screen.queryByTestId('bulk-bar')).toBeNull();

    rerender(
      <LazyMotion features={domLayout} strict>
        <MotionFloatBar testId="bulk-bar" visible>
          批操作条
        </MotionFloatBar>
      </LazyMotion>,
    );

    expect(screen.getByTestId('bulk-bar')).toBeTruthy();
    expect(screen.getByText('批操作条')).toBeTruthy();

    rerender(
      <LazyMotion features={domLayout} strict>
        <MotionFloatBar testId="bulk-bar" visible={false}>
          批操作条
        </MotionFloatBar>
      </LazyMotion>,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('bulk-bar')).toBeNull();
    });
  });

  it('PublishPulse 保持子元素渲染并响应 pulseKey 递增', () => {
    const { rerender } = renderWithStrictMotion(
      <PublishPulse pulseKey={0}>
        <span>草稿</span>
      </PublishPulse>,
    );

    expect(screen.getByText('草稿')).toBeTruthy();

    rerender(
      <LazyMotion features={domLayout} strict>
        <PublishPulse pulseKey={1}>
          <span>已上架</span>
        </PublishPulse>
      </LazyMotion>,
    );

    expect(screen.getByText('已上架')).toBeTruthy();
  });

  it('MotionSize 在内容尺寸变更时通过 WAAPI 过渡并在 onfinish 后恢复 overflow', () => {
    const observerState: {
      callback: ResizeObserverCallback | null;
      instance: ResizeObserver | null;
    } = { callback: null, instance: null };

    class MockResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerState.callback = callback;
        observerState.instance = this;
      }
      disconnect(): void {
        // pass
      }
      observe(): void {
        // pass
      }
      unobserve(): void {
        // pass
      }
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    MotionGlobalConfig.skipAnimations = false;

    const { container } = renderWithStrictMotion(
      <MotionSize className="size-shell">
        <div>动态内容</div>
      </MotionSize>,
    );

    const outer = container.querySelector('.size-shell');
    expect(outer).toBeInstanceOf(HTMLElement);
    if (
      !(outer instanceof HTMLElement) ||
      observerState.callback === null ||
      observerState.instance === null
    ) {
      throw new Error('Expected MotionSize outer element and ResizeObserver callback');
    }

    const animation = new Animation();
    vi.spyOn(animation, 'cancel').mockImplementation(() => {
      // pass
    });
    const animateSpy = vi.spyOn(outer, 'animate').mockReturnValue(animation);

    const { callback, instance } = observerState;
    const triggerResize = (height: number) => {
      const size: ResizeObserverSize = { blockSize: height, inlineSize: 320 };
      const entry: ResizeObserverEntry = {
        borderBoxSize: [size],
        contentBoxSize: [size],
        contentRect: outer.getBoundingClientRect(),
        devicePixelContentBoxSize: [size],
        target: outer,
      };
      callback([entry], instance);
    };

    triggerResize(560);
    expect(animateSpy).not.toHaveBeenCalled();
    expect(outer.style.overflow).toBe('');

    triggerResize(210);
    expect(animateSpy).toHaveBeenCalledWith(
      [{ height: '560px' }, { height: '210px' }],
      expect.objectContaining({ duration: 260 }),
    );
    expect(outer.style.overflow).toBe('hidden');

    animation.dispatchEvent(new Event('finish'));
    expect(outer.style.overflow).toBe('');
  });
});
